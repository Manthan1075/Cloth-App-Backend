import mongoose from "mongoose";
import { compare, hash } from "bcrypt";
import crypto from "crypto";
import { User } from "../models/user.model.js";
import { generateToken } from "../utils/generateToken.js";
import {
  uploadImage,
  deleteImage,
  getCloudinaryPublicIdFromUrl,
} from "../utils/imageUpload.js";
import { sendEmail } from "../utils/emailSend.js";
import { EmailOtpChallenge } from "../models/emailOtpChallenge.model.js";
import {
  clearResetToken,
  getUserID,
  setResetToken,
  validateToken,
  validateOTP,
  setOTP,
} from "../utils/store.js";
import { sendSms } from "../utils/sendOTP.js";
import {
  OTP_MAX_ATTEMPTS,
  OTP_MAX_SENDS_PER_WINDOW,
  OTP_RESEND_COOLDOWN_MS,
  OTP_SEND_WINDOW_MS,
  OTP_TTL_MS,
  generateEmailOtp,
  hashEmailOtp,
  hashRegistrationToken,
  secureHashEquals,
} from "../utils/emailOtp.js";

const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "strict",
};

const loginCookieOptions = {
  ...cookieOptions,
  maxAge: 7 * 24 * 60 * 60 * 1000,
};

const sendServerError = (res, error, label) => {
  console.error(`${label}:`, error);

  return res.status(500).json({
    success: false,
    message: "Something went wrong on our side. Please try again later.",
  });
};

const sanitizeUser = (user) => {
  if (!user) return null;

  const data = user.toObject ? user.toObject() : { ...user };
  delete data.password;
  return data;
};

const isValidObjectId = (id) => mongoose.Types.ObjectId.isValid(id);

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function generateOTP() {
  return generateEmailOtp();
}

const normalizeEmail = (email) =>
  typeof email === "string" ? email.trim().toLowerCase() : "";

const validEmail = (email) =>
  typeof email === "string" &&
  email.length <= 254 &&
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

const otpRequestError = (statusCode, message, retryAfterSeconds = undefined) =>
  Object.assign(new Error(message), { statusCode, retryAfterSeconds });

export const issueEmailOtp = async ({
  email,
  purpose,
  registrationToken,
  pendingRegistration,
  sendEmailFn = sendEmail,
  nowProvider = () => new Date(),
}) => {
  const now = nowProvider();
  let existing = await EmailOtpChallenge.findOne({ email, purpose });

  if (existing?.lastSentAt) {
    const cooldownRemaining =
      OTP_RESEND_COOLDOWN_MS - (now.getTime() - existing.lastSentAt.getTime());
    if (cooldownRemaining > 0) {
      throw otpRequestError(
        429,
        "Please wait before requesting another verification code.",
        Math.ceil(cooldownRemaining / 1000),
      );
    }
  }

  const windowExpired =
    !existing?.windowStartedAt ||
    now.getTime() - existing.windowStartedAt.getTime() >= OTP_SEND_WINDOW_MS;
  if (
    existing &&
    !windowExpired &&
    existing.sendCount >= OTP_MAX_SENDS_PER_WINDOW
  ) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil(
        (OTP_SEND_WINDOW_MS -
          (now.getTime() - existing.windowStartedAt.getTime())) /
          1000,
      ),
    );
    throw otpRequestError(
      429,
      "Too many verification code requests. Please try again later.",
      retryAfterSeconds,
    );
  }

  const otp = generateEmailOtp();
  const otpHash = hashEmailOtp({ otp, email, purpose });
  const nextRegistrationToken =
    purpose === "signup"
      ? registrationToken || crypto.randomBytes(32).toString("hex")
      : undefined;
  const setValues = {
    otpHash,
    expiresAt: new Date(now.getTime() + OTP_TTL_MS),
    lastSentAt: now,
    attempts: 0,
    consumedAt: null,
    verifiedAt: null,
  };
  const unsetValues = {};

  if (purpose === "signup") {
    Object.assign(setValues, {
      registrationTokenHash: hashRegistrationToken(nextRegistrationToken),
      name: pendingRegistration.name,
      phone: pendingRegistration.phone,
      passwordHash: pendingRegistration.passwordHash,
    });
  } else {
    unsetValues.registrationTokenHash = "";
    unsetValues.name = "";
    unsetValues.phone = "";
    unsetValues.passwordHash = "";
  }

  let challenge;
  if (existing) {
    const update = { $set: setValues };
    if (windowExpired) {
      setValues.windowStartedAt = now;
      setValues.sendCount = 1;
    } else {
      update.$inc = { sendCount: 1 };
    }
    if (Object.keys(unsetValues).length) update.$unset = unsetValues;

    challenge = await EmailOtpChallenge.findOneAndUpdate(
      { _id: existing._id, lastSentAt: existing.lastSentAt },
      update,
      { new: true },
    );
    if (!challenge) {
      throw otpRequestError(
        429,
        "Please wait before requesting another verification code.",
        60,
      );
    }
  } else {
    Object.assign(setValues, { windowStartedAt: now, sendCount: 1 });
    try {
      challenge = await EmailOtpChallenge.create({
        email,
        purpose,
        ...setValues,
      });
    } catch (error) {
      if (error?.code === 11000) {
        return issueEmailOtp({
          email,
          purpose,
          registrationToken,
          pendingRegistration,
          sendEmailFn,
          nowProvider,
        });
      }
      throw error;
    }
  }

  const delivery = await sendEmailFn({
    to: email,
    subject: "Your Email Verification Code",
    type: "emailVerificationOTP",
    data: { otp },
  });
  if (!delivery?.success) {
    await EmailOtpChallenge.deleteOne({ _id: challenge._id, otpHash });
    throw otpRequestError(
      502,
      "Could not send a verification code. Please try again.",
    );
  }

  return {
    registrationToken: nextRegistrationToken,
    resendAfterSeconds: Math.ceil(OTP_RESEND_COOLDOWN_MS / 1000),
  };
};

export const createUser = async (req, res) => {
  try {
    const verificationToken = req.body?.verificationToken;
    if (typeof verificationToken !== "string" || verificationToken.length !== 64) {
      return res.status(400).json({
        success: false,
        message: "A verified email registration session is required.",
      });
    }

    const now = new Date();
    const sessionHash = hashRegistrationToken(verificationToken);
    const registration = await EmailOtpChallenge.findOne({
      purpose: "signup",
      registrationTokenHash: sessionHash,
      verifiedAt: { $ne: null },
      consumedAt: null,
      expiresAt: { $gt: now },
    }).select("+passwordHash +name +phone");

    if (!registration) {
      return res.status(410).json({
        success: false,
        message: "Email verification has expired. Please start signup again.",
      });
    }

    const existingUser = await User.findOne({
      $or: [
        { phone: registration.phone },
        { email: { $regex: `^${escapeRegex(registration.email)}$`, $options: "i" } },
      ],
    }).select("_id");
    if (existingUser) {
      return res.status(409).json({
        success: false,
        message: "This email or mobile is already registered. Please use different details.",
      });
    }

    const claimedRegistration = await EmailOtpChallenge.findOneAndUpdate(
      {
        _id: registration._id,
        verifiedAt: { $ne: null },
        consumedAt: null,
        expiresAt: { $gt: now },
      },
      { $set: { consumedAt: now } },
      { new: true },
    ).select("+passwordHash +name +phone");
    if (!claimedRegistration) {
      return res.status(410).json({
        success: false,
        message: "This registration has already been completed or has expired.",
      });
    }

    const user = await User.create({
      name: claimedRegistration.name,
      email: claimedRegistration.email,
      password: claimedRegistration.passwordHash,
      phone: claimedRegistration.phone,
      profileCompletionRequired: true,
    });

    const token = generateToken(user);
    res.cookie("token", token, loginCookieOptions);
    return res.status(201).json({
      success: true,
      message: "Account created successfully.",
      token,
      user: sanitizeUser(user),
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "This email or mobile is already registered. Please use different details.",
      });
    }

    return sendServerError(res, error, "Create User Error");
  }
};

export const loginUser = async (req, res) => {
  try {
    const email = normalizeEmail(req.body?.email);
    const otp = String(req.body?.otp || "");
    if (!validEmail(email) || !/^\d{6}$/.test(otp)) {
      return res.status(400).json({
        success: false,
        message: "A valid email address and six-digit verification code are required.",
      });
    }

    const now = new Date();
    const challenge = await EmailOtpChallenge.findOne({
      email,
      purpose: "login",
      consumedAt: null,
      expiresAt: { $gt: now },
    }).select("+otpHash");
    if (!challenge) {
      return res.status(410).json({
        success: false,
        message: "This verification code has expired. Please request a new code.",
      });
    }
    if (challenge.attempts >= OTP_MAX_ATTEMPTS) {
      return res.status(429).json({
        success: false,
        message: "Too many incorrect codes. Please request a new code.",
      });
    }

    const expectedHash = hashEmailOtp({ otp, email, purpose: "login" });
    if (!secureHashEquals(challenge.otpHash, expectedHash)) {
      const attempt = await EmailOtpChallenge.findOneAndUpdate(
        {
          _id: challenge._id,
          consumedAt: null,
          expiresAt: { $gt: now },
          attempts: { $lt: OTP_MAX_ATTEMPTS },
        },
        { $inc: { attempts: 1 } },
        { new: true },
      );
      const tooManyAttempts = !attempt || attempt.attempts >= OTP_MAX_ATTEMPTS;
      return res.status(tooManyAttempts ? 429 : 401).json({
        success: false,
        message: tooManyAttempts
          ? "Too many incorrect codes. Please request a new code."
          : "The verification code is incorrect.",
      });
    }

    const user = await User.findOne({
      email: { $regex: `^${escapeRegex(email)}$`, $options: "i" },
    });
    if (!user) {
      return res.status(404).json({
        success: false,
        message: "No account was found with this email address. Please sign up first.",
      });
    }
    if (user.status === "blocked") {
      return res.status(403).json({
        success: false,
        message: "Your account has been blocked. Please contact support for help.",
      });
    }

    const consumedChallenge = await EmailOtpChallenge.findOneAndUpdate(
      {
        _id: challenge._id,
        otpHash: challenge.otpHash,
        consumedAt: null,
        expiresAt: { $gt: now },
        attempts: { $lt: OTP_MAX_ATTEMPTS },
      },
      { $set: { consumedAt: now }, $unset: { otpHash: "" } },
      { new: true },
    );
    if (!consumedChallenge) {
      return res.status(401).json({
        success: false,
        message: "This verification code is no longer valid. Please request a new code.",
      });
    }

    user.lastLogin = new Date();
    await user.save();
    const token = generateToken(user);
    res.cookie("token", token, loginCookieOptions);
    return res.status(200).json({
      success: true,
      message: "Login successful.",
      token,
      user: sanitizeUser(user),
    });
  } catch (error) {
    return sendServerError(res, error, "Login User Error");
  }
};

export const logoutUser = (_req, res) => {
  res.clearCookie("token", cookieOptions);
  return res.status(200).json({
    success: true,
    message: "Logged out successfully.",
  });
};

export const sendOTPToPhone = async (req, res) => {
  try {
    const { phone } = req.body;

    if (!phone) {
      return res.status(400).json({
        success: false,
        message: "Phone number is required",
      });
    }

    const otpCode = generateOTP();

    setOTP({ otp: otpCode, phone: phone, expiry: Date.now() + 5 * 60 * 1000 });

    // const response = await axios.post(
    //   "https://mysmsgate.net/api/v1/send",
    //   {
    //     to: phone,
    //     message: `${otpCode}`,
    //     device_id: process.env.SMS_DEVICE_ID,
    //     slot: 0,
    //   },
    //   {
    //     headers: {
    //       Authorization: `Bearer ${process.env.SMS_API_KEY}`,
    //       "Content-Type": "application/json",
    //     },
    //   }
    // );

    // const result = await sendSms(phone, `${otpCode}`)
    // console.log('SMS RES :', result);

    return res.status(200).json({
      success: true,
      message: "OTP SENT SUCCESSFULLY",
    });

  } catch (error) {
    console.error("Error sending OTP to phone:", error);
    return res.status(500).json({
      success: false,
      message: "Internal Server Error, Please Try Again",
    })
  }
}

export const sendRegistrationOTP = async (req, res) => {
  try {
    const { registrationToken } = req.body || {};
    let pendingRegistration;
    let normalizedEmail;

    if (registrationToken) {
      if (typeof registrationToken !== "string" || registrationToken.length !== 64) {
        return res.status(410).json({
          success: false,
          message: "This registration session has expired. Please start again.",
        });
      }
      const challenge = await EmailOtpChallenge.findOne({
        email: { $exists: true },
        purpose: "signup",
        registrationTokenHash: hashRegistrationToken(registrationToken),
        consumedAt: null,
      }).select("+passwordHash +name +phone");
      if (!challenge || challenge.verifiedAt) {
        return res.status(410).json({
          success: false,
          message: "This registration session has expired. Please start again.",
        });
      }
      normalizedEmail = challenge.email;
      pendingRegistration = {
        name: challenge.name,
        phone: challenge.phone,
        passwordHash: challenge.passwordHash,
      };
    } else {
      const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
      normalizedEmail = normalizeEmail(req.body?.email);
      const phone = typeof req.body?.phone === "string" ? req.body.phone.trim() : "";
      const password = req.body?.password;

      if (name.length < 2 || name.length > 80) {
        return res.status(400).json({ success: false, message: "Enter a name between 2 and 80 characters." });
      }
      if (!validEmail(normalizedEmail)) {
        return res.status(400).json({ success: false, message: "Enter a valid email address." });
      }
      if (!/^[6-9]\d{9}$/.test(phone)) {
        return res.status(400).json({ success: false, message: "Enter a valid 10-digit Indian mobile number." });
      }
      if (typeof password !== "string" || password.length < 8 || password.length > 128) {
        return res.status(400).json({ success: false, message: "Password must be between 8 and 128 characters." });
      }

      const [phoneOwner, emailOwner] = await Promise.all([
        User.findOne({ phone }).select("_id"),
        User.findOne({ email: { $regex: `^${escapeRegex(normalizedEmail)}$`, $options: "i" } }).select("_id"),
      ]);
      if (phoneOwner) return res.status(409).json({ success: false, message: "This mobile number is already registered." });
      if (emailOwner) return res.status(409).json({ success: false, message: "This email is already registered." });

      pendingRegistration = {
        name,
        phone,
        passwordHash: await hash(password, 10),
      };
    }

    const result = await issueEmailOtp({
      email: normalizedEmail,
      purpose: "signup",
      registrationToken,
      pendingRegistration,
    });
    return res.status(200).json({
      success: true,
      message: "Verification code sent to your email.",
      registrationToken: result.registrationToken,
      resendAfterSeconds: result.resendAfterSeconds,
    });
  } catch (error) {
    if (error?.statusCode) {
      return res.status(error.statusCode).json({
        success: false,
        message: error.message,
        ...(error.retryAfterSeconds ? { retryAfterSeconds: error.retryAfterSeconds } : {}),
      });
    }
    return sendServerError(res, error, "Send Registration OTP Error");
  }
};

export const verifyRegistrationOTP = async (req, res) => {
  try {
    const { registrationToken } = req.body || {};
    const otp = String(req.body?.otp || "");
    if (
      typeof registrationToken !== "string" ||
      registrationToken.length !== 64 ||
      !/^\d{6}$/.test(otp)
    ) {
      return res.status(400).json({ success: false, message: "Enter the six-digit verification code." });
    }

    const now = new Date();
    const challenge = await EmailOtpChallenge.findOne({
      purpose: "signup",
      registrationTokenHash: hashRegistrationToken(registrationToken),
      consumedAt: null,
      expiresAt: { $gt: now },
    }).select("+otpHash");
    if (!challenge) {
      return res.status(410).json({ success: false, message: "This registration session has expired. Please request a new code." });
    }
    if (challenge.verifiedAt) {
      return res.status(410).json({ success: false, message: "This verification code has already been used." });
    }
    if (challenge.attempts >= OTP_MAX_ATTEMPTS) {
      return res.status(429).json({ success: false, message: "Too many incorrect codes. Please request a new code." });
    }

    const expectedHash = hashEmailOtp({ otp, email: challenge.email, purpose: "signup" });
    if (!secureHashEquals(challenge.otpHash, expectedHash)) {
      const attempt = await EmailOtpChallenge.findOneAndUpdate(
        {
          _id: challenge._id,
          consumedAt: null,
          expiresAt: { $gt: now },
          attempts: { $lt: OTP_MAX_ATTEMPTS },
        },
        { $inc: { attempts: 1 } },
        { new: true },
      );
      const tooManyAttempts = !attempt || attempt.attempts >= OTP_MAX_ATTEMPTS;
      return res.status(tooManyAttempts ? 429 : 401).json({
        success: false,
        message: tooManyAttempts
          ? "Too many incorrect codes. Please request a new code."
          : "The verification code is incorrect.",
      });
    }

    const verified = await EmailOtpChallenge.findOneAndUpdate(
      {
        _id: challenge._id,
        otpHash: challenge.otpHash,
        verifiedAt: null,
        consumedAt: null,
        expiresAt: { $gt: now },
        attempts: { $lt: OTP_MAX_ATTEMPTS },
      },
      { $set: { verifiedAt: now }, $unset: { otpHash: "" } },
      { new: true },
    );
    if (!verified) {
      return res.status(410).json({ success: false, message: "This verification code is no longer valid. Please request a new code." });
    }

    return res.status(200).json({
      success: true,
      message: "Email verified successfully.",
    });
  } catch (error) {
    return sendServerError(res, error, "Verify Registration OTP Error");
  }
};

export const sendLoginEmailOTP = async (req, res) => {
  try {
    const email = normalizeEmail(req.body?.email);
    if (!validEmail(email)) {
      return res.status(400).json({ success: false, message: "Enter a valid email address." });
    }

    const user = await User.findOne({
      email: { $regex: `^${escapeRegex(email)}$`, $options: "i" },
    }).select("_id status");
    if (!user) {
      return res.status(404).json({ success: false, message: "No account was found with this email address. Please sign up first." });
    }
    if (user.status === "blocked") {
      return res.status(403).json({ success: false, message: "Your account has been blocked. Please contact support for help." });
    }

    const result = await issueEmailOtp({ email, purpose: "login" });
    return res.status(200).json({
      success: true,
      message: "Verification code sent to your email.",
      resendAfterSeconds: result.resendAfterSeconds,
    });
  } catch (error) {
    if (error?.statusCode) {
      return res.status(error.statusCode).json({
        success: false,
        message: error.message,
        ...(error.retryAfterSeconds ? { retryAfterSeconds: error.retryAfterSeconds } : {}),
      });
    }
    return sendServerError(res, error, "Send Login OTP Error");
  }
};

export const createAdmin = async (req, res) => {
  try {

    const { name, phone, email, password } = req.body;
    const finalEmail = normalizeEmail(email);

    if (!finalEmail || !password) {
      return res.status(400).json({
        success: false,
        message: "Email and password are required.",
      });
    }

    const isUserExist = await User.findOne({ email: finalEmail, role: "admin" });
    if (isUserExist) {
      return res.status(400).json({
        success: false,
        message: "Admin account already exist.",
      });
    }

    const hashedPassword = await hash(password, 10);
    const newUser = new User({
      name,
      phone,
      email: finalEmail,
      password: hashedPassword,
      role: "admin",
    });

    await newUser.save();

    return res.status(200).json({
      success: true,
      message: "Admin created successfully.",
      user: sanitizeUser(newUser),
    });

  } catch (error) {
    console.log("createAdmin Error", error)
    return res.status(500).json({
      success: false,
      message: "Internal Server Error, Please Try Again",
    })
  }
}

export const loginAdmin = async (req, res) => {
  try {
    const { email, password } = req.body;
    const finalEmail = normalizeEmail(email);


    console.log(finalEmail);

    if (!finalEmail || !password) {
      return res.status(400).json({
        success: false,
        message: "Email and password are required for admin login.",
      });
    }

    const adminUser = await User.findOne({ email: finalEmail, role: "admin" });

    if (!adminUser || !adminUser.password) {
      return res.status(401).json({
        success: false,
        message: "Invalid admin email or password.",
      });
    }

    const isPasswordValid = await compare(password, adminUser.password);

    if (!isPasswordValid) {
      return res.status(401).json({
        success: false,
        message: "Invalid admin email or password.",
      });
    }

    if (adminUser.status === "blocked") {
      return res.status(403).json({
        success: false,
        message: "This admin account is blocked. Please contact the owner.",
      });
    }

    adminUser.lastLogin = new Date();
    await adminUser.save();

    const token = generateToken(adminUser);

    res.cookie("token", token, loginCookieOptions);

    return res.status(200).json({
      success: true,
      message: "Admin login successful.",
      token,
      user: sanitizeUser(adminUser),
    });
  } catch (error) {
    return sendServerError(res, error, "Admin Login Error");
  }
};

export const editUser = async (req, res) => {
  try {
    const userId = req.user?._id || req.params.id;
    const { name, email, address, city, state, pincode } = req.body;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Please log in before updating your profile.",
      });
    }

    if (!isValidObjectId(userId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid user id.",
      });
    }

    const user = await User.findById(userId);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found. Please log in again and try once more.",
      });
    }

    const finalEmail = normalizeEmail(email);
    if (finalEmail && finalEmail !== user.email) {
      const emailOwner = await User.findOne({
        email: finalEmail,
        _id: { $ne: user._id },
      });

      if (emailOwner) {
        return res.status(409).json({
          success: false,
          message: "This email is already used by another account.",
        });
      }

      user.email = finalEmail;
    }

    if (name) user.name = name.trim();

    if (address || city || state || pincode) {
      user.address = {
        address: address ?? user.address?.address,
        city: city ?? user.address?.city,
        state: state ?? user.address?.state,
        pincode: pincode ?? user.address?.pincode,
      };
    }

    if (req.file) {
      const uploadedAvatar = await uploadImage(req.file, "user-avatar");

      if (!uploadedAvatar?.url) {
        return res.status(500).json({
          success: false,
          message: "Avatar upload failed. Please try again.",
        });
      }

      const oldAvatarId = getCloudinaryPublicIdFromUrl(user.avatar);
      if (oldAvatarId) {
        await deleteImage(oldAvatarId).catch((error) =>
          console.error("Old Avatar Delete Error:", error),
        );
      }

      user.avatar = uploadedAvatar.url;
    }

    await user.save();

    return res.status(200).json({
      success: true,
      message: "Profile updated successfully.",
      user: sanitizeUser(user),
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({
        success: false,
        message:
          "The updated details conflict with another account. Please check and try again.",
      });
    }

    return sendServerError(res, error, "Edit User Error");
  }
};

export const updateCustomerProfile = async (req, res) => {
  try {
    const userId = req.user?._id;
    if (!userId || !isValidObjectId(userId)) {
      return res.status(401).json({ success: false, message: "Please sign in to update your profile." });
    }

    if (req.user.role !== "customer") {
      return res.status(403).json({ success: false, message: "This profile form is for customer accounts." });
    }

    const body = req.body || {};
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const email = normalizeEmail(body.email);

    if (name.length < 2 || name.length > 80) {
      return res.status(400).json({ success: false, message: "Enter a name between 2 and 80 characters." });
    }

    if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ success: false, message: "Enter a valid email address." });
    }

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ success: false, message: "Account not found. Please sign in again." });
    }

    if (user.status === "blocked") {
      return res.status(403).json({ success: false, message: "This account is blocked. Please contact support." });
    }

    if (email !== user.email) {
      const emailOwner = await User.findOne({
        email: { $regex: `^${escapeRegex(email)}$`, $options: "i" },
        _id: { $ne: user._id },
      }).select("_id");

      if (emailOwner) {
        return res.status(409).json({ success: false, message: "This email is already used by another account." });
      }
    }

    const allowedGenders = ["", "female", "male"];
    if (Object.hasOwn(body, "gender")) {
      if (typeof body.gender !== "string" || !allowedGenders.includes(body.gender)) {
        return res.status(400).json({ success: false, message: "Choose a valid gender option." });
      }
      user.gender = body.gender;
    }

    if (Object.hasOwn(body, "dateOfBirth")) {
      if (body.dateOfBirth === "" || body.dateOfBirth === null) {
        user.dateOfBirth = null;
      } else {
        const birthDateString = typeof body.dateOfBirth === "string" ? body.dateOfBirth : "";
        const birthDate = new Date(`${birthDateString}T00:00:00.000Z`);
        const todayInIndia = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
        const isValidDate = /^\d{4}-\d{2}-\d{2}$/.test(birthDateString)
          && !Number.isNaN(birthDate.valueOf())
          && birthDate.toISOString().slice(0, 10) === birthDateString
          && birthDateString >= "1900-01-01"
          && birthDateString <= todayInIndia;
        if (!isValidDate) {
          return res.status(400).json({ success: false, message: "Enter a valid date of birth that is not in the future." });
        }
        user.dateOfBirth = birthDate;
      }
    }

    if (Object.hasOwn(body, "alternatePhone")) {
      const alternatePhone = typeof body.alternatePhone === "string" ? body.alternatePhone.trim() : null;
      if (alternatePhone === null || (alternatePhone && !/^[6-9]\d{9}$/.test(alternatePhone))) {
        return res.status(400).json({ success: false, message: "Enter a valid 10-digit alternate mobile number." });
      }
      if (alternatePhone && alternatePhone === user.phone) {
        return res.status(400).json({ success: false, message: "Alternate mobile number must differ from your verified mobile." });
      }
      user.alternatePhone = alternatePhone;
    }

    if (Object.hasOwn(body, "address")) {
      if (!body.address || typeof body.address !== "object" || Array.isArray(body.address)) {
        return res.status(400).json({ success: false, message: "Address must be an object." });
      }

      const address = user.address?.toObject?.() || user.address || {};
      const nextAddress = { ...address };
      for (const field of ["address", "city", "state", "pincode"]) {
        if (!Object.hasOwn(body.address, field)) continue;
        if (typeof body.address[field] !== "string") {
          return res.status(400).json({ success: false, message: `Address ${field} must be text.` });
        }
        const value = body.address[field].trim();
        const maxLength = field === "address" ? 200 : 100;
        if (value.length > maxLength) {
          return res.status(400).json({ success: false, message: `Address ${field} is too long.` });
        }
        if (field === "pincode" && value && !/^\d{6}$/.test(value)) {
          return res.status(400).json({ success: false, message: "Enter a valid 6-digit postal code." });
        }
        nextAddress[field] = value;
      }
      user.address = nextAddress;
    }

    user.name = name;
    user.email = email;
    user.profileCompletedAt = user.profileCompletedAt || new Date();
    user.profileCompletionRequired = false;
    await user.save();

    return res.status(200).json({
      success: true,
      message: "Your AUREVE profile has been updated.",
      user: sanitizeUser(user),
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({ success: false, message: "This email is already used by another account." });
    }
    return sendServerError(res, error, "Update Customer Profile Error");
  }
};

export const getUser = async (req, res) => {
  try {
    const id = req.params?.id || req.user?.id || req.user?._id;

    if (!id) {
      return res.status(400).json({
        success: false,
        message: "User id is required.",
      });
    }

    if (!isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid user id.",
      });
    }

    const user = await User.findById(id).select("-password");

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found.",
      });
    }

    return res.status(200).json({
      success: true,
      message: "User fetched successfully.",
      user,
    });
  } catch (error) {
    return sendServerError(res, error, "Get User Error");
  }
};

export const verifyPhoneForLogin = async (req, res) => {
  try {
    const { phone } = req.body;

    if (!phone) {
      return res.status(400).json({
        success: false,
        message: "Phone number is required.",
      });
    }

    const user = await User.findOne({ phone: phone.trim() }).select(
      "_id status phone",
    );

    if (!user) {
      return res.status(404).json({
        success: false,
        message:
          "No account exists with this phone number. Please sign up first.",
      });
    }

    if (user.status === "blocked") {
      return res.status(403).json({
        success: false,
        message:
          "Your account has been blocked. Please contact support for help.",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Phone number verified. You can send OTP now.",
    });
  } catch (error) {
    return sendServerError(res, error, "Verify Phone Error");
  }
};

export const getAllUsers = async (req, res) => {
  try {
    const {
      name,
      search,
      phone,
      email,
      status,
      role,
      sort = "newest",
      date,
      page = 1,
      limit = 10,
    } = req.query;

    const pageNumber = Math.max(Number(page) || 1, 1);
    const limitNumber = Math.min(Math.max(Number(limit) || 10, 1), 100);
    const skip = (pageNumber - 1) * limitNumber;
    const filter = {};

    const keyword = search || name;
    if (keyword) {
      const regex = new RegExp(escapeRegex(keyword.trim()), "i");
      filter.$or = [{ name: regex }, { phone: regex }, { email: regex }];
    }

    if (phone) filter.phone = new RegExp(escapeRegex(phone.trim()), "i");
    if (email) filter.email = new RegExp(escapeRegex(email.trim()), "i");
    if (status) filter.status = status;
    if (role) filter.role = role;

    if (date) {
      const [start, end] = date.split(",");
      const startDate = start ? new Date(start) : null;
      const endDate = end ? new Date(end) : null;

      if (startDate && Number.isNaN(startDate.getTime())) {
        return res.status(400).json({
          success: false,
          message: "Invalid start date. Please use YYYY-MM-DD format.",
        });
      }

      if (endDate && Number.isNaN(endDate.getTime())) {
        return res.status(400).json({
          success: false,
          message: "Invalid end date. Please use YYYY-MM-DD format.",
        });
      }

      filter.createdAt = {};
      if (startDate) filter.createdAt.$gte = startDate;
      if (endDate) {
        endDate.setHours(23, 59, 59, 999);
        filter.createdAt.$lte = endDate;
      }
    }

    let sortOption = { createdAt: -1 };
    if (sort === "oldest") sortOption = { createdAt: 1 };
    if (sort === "name-asc") sortOption = { name: 1 };
    if (sort === "name-desc") sortOption = { name: -1 };

    const [users, totalUsers] = await Promise.all([
      User.find(filter)
        .select("-password")
        .sort(sortOption)
        .skip(skip)
        .limit(limitNumber),
      User.countDocuments(filter),
    ]);

    return res.status(200).json({
      success: true,
      message: users.length
        ? "Users fetched successfully."
        : "No users found for the selected filters.",
      users,
      totalUsers,
      currentPage: pageNumber,
      totalPages: Math.ceil(totalUsers / limitNumber) || 1,
      limit: limitNumber,
    });
  } catch (error) {
    return sendServerError(res, error, "Get All Users Error");
  }
};

export const toggleBlock = async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!id) {
      return res.status(400).json({
        success: false,
        message: "User id is required.",
      });
    }

    if (!isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid user id.",
      });
    }

    const nextStatus = status === "active" ? "active" : "blocked";
    const user = await User.findById(id);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found.",
      });
    }

    if (user.role === "admin" && nextStatus === "blocked") {
      return res.status(400).json({
        success: false,
        message: "Admin accounts cannot be blocked from this user action.",
      });
    }

    user.status = nextStatus;
    await user.save();

    return res.status(200).json({
      success: true,
      message:
        nextStatus === "blocked"
          ? "User blocked successfully."
          : "User unblocked successfully.",
      user: sanitizeUser(user),
    });
  } catch (error) {
    return sendServerError(res, error, "Block User Error");
  }
};

export const changeAdminPassword = async (req, res) => {
  try {
    const { email, oldPassword, newPassword } = req.body;
    const finalEmail = normalizeEmail(email);

    if (!finalEmail || !oldPassword || !newPassword) {
      return res.status(400).json({
        success: false,
        message: "Email, old password, and new password are required.",
      });
    }

    if (newPassword.length < 6) {
      return res.status(400).json({
        success: false,
        message: "New password must be at least 6 characters long.",
      });
    }

    const adminUser = await User.findOne({ email: finalEmail, role: "admin" });

    if (!adminUser || !adminUser.password) {
      return res.status(404).json({
        success: false,
        message: "Admin account not found.",
      });
    }

    const isOldPasswordValid = await compare(oldPassword, adminUser.password);

    if (!isOldPasswordValid) {
      return res.status(401).json({
        success: false,
        message: "Old password is incorrect.",
      });
    }

    adminUser.password = await hash(newPassword, 10);
    await adminUser.save();

    return res.status(200).json({
      success: true,
      message: "Admin password changed successfully.",
    });
  } catch (error) {
    return sendServerError(res, error, "Change Admin Password Error");
  }
};

export const forgetPassword = async (req, res) => {
  try {
    const { email } = req.body;
    const finalEmail = normalizeEmail(email);

    if (!finalEmail) {
      return res.status(400).json({
        success: false,
        message: "Email is required to reset the password.",
      });
    }

    const adminUser = await User.findOne({ email: finalEmail, role: "admin" });

    if (!adminUser) {
      return res.status(404).json({
        success: false,
        message: "Admin account not found with this email.",
      });
    }

    const resetToken = crypto.randomBytes(32).toString("hex");

    setResetToken({
      id: adminUser._id,
      token: resetToken,
      expiry: Date.now() + 60 * 60 * 1000,
    });

    const resetredirectUrl = `${process.env.FRONTEND_URL || "http://localhost:5173"}/reset-password/${resetToken}`;
    const emailResult = await sendEmail({
      to: finalEmail,
      subject: "Reset your CK Fashion admin password",
      type: "forgetPassword",
      data: {
        redirectUrl: resetredirectUrl,
      },
    });

    if (!emailResult.success) {
      clearResetToken();
      return res.status(500).json({
        success: false,
        message: "We could not send the reset email. Please try again later.",
      });
    }

    return res.status(200).json({
      success: true,
      message:
        "Password reset redirectUrl sent successfully. Please check your email.",
    });
  } catch (error) {
    return sendServerError(res, error, "Forget Password Error");
  }
};

export const resetPassword = async (req, res) => {
  try {
    const { resetToken } = req.params;
    const { password } = req.body;

    if (!resetToken) {
      return res.status(400).json({
        success: false,
        message: "Reset token is required.",
      });
    }

    if (!password) {
      return res.status(400).json({
        success: false,
        message: "New password is required.",
      });
    }

    const isTokenValid = validateToken(resetToken);

    if (!isTokenValid) {
      return res.status(400).json({
        success: false,
        message:
          "This password reset redirectUrl is invalid or expired. Please request a new one.",
      });
    }

    const adminId = getUserID();
    const adminUser = await User.findOne({ _id: adminId, role: "admin" });

    if (!adminUser) {
      clearResetToken();
      return res.status(404).json({
        success: false,
        message: "Admin account not found for this reset request.",
      });
    }

    adminUser.password = await hash(password, 10);
    await adminUser.save();
    clearResetToken();

    return res.status(200).json({
      success: true,
      message:
        "Password reset successfully. You can now log in with the new password.",
    });
  } catch (error) {
    return sendServerError(res, error, "Reset Password Error");
  }
};
