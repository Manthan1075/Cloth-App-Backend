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
import {
  clearResetToken,
  getUserID,
  setResetToken,
  validateToken,
  validateOTP,
  setOTP,
  setRegistrationChallenge,
  getRegistrationChallenge,
  clearRegistrationChallenge,
} from "../utils/store.js";
import axios from 'axios';
import { sendSms } from "../utils/sendOTP.js";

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
  return Math.floor(100000 + Math.random() * 900000).toString();
}

const normalizeEmail = (email) => email?.trim().toLowerCase();

export const createUser = async (req, res) => {
  try {
    if (req.body?.verificationToken) {
      const { verificationToken } = req.body;
      const registration = getRegistrationChallenge(verificationToken);
      if (!registration?.verified) {
        return res.status(401).json({ success: false, message: "Verify your mobile number before creating an account." });
      }

      const existingUser = await User.findOne({
        $or: [{ phone: registration.phone }, { email: registration.email }],
      });
      if (existingUser) {
        clearRegistrationChallenge(verificationToken);
        return res.status(409).json({ success: false, message: "This email or mobile is already registered." });
      }

      const user = await User.create({
        name: registration.name,
        email: registration.email,
        password: await hash(registration.password, 10),
        phone: registration.phone,
        profileCompletionRequired: true,
      });
      clearRegistrationChallenge(verificationToken);

      const token = generateToken(user);
      res.cookie("token", token, loginCookieOptions);
      return res.status(201).json({
        success: true,
        message: "Account created successfully.",
        token,
        user: sanitizeUser(user),
      });
    }

    const { phone, otp } = req.body;

    if (!phone || !otp) {
      return res.status(400).json({
        success: false,
        message: "phone and otp number are required.",
      });
    }

    if (!validateOTP(phone, otp)) {
      return res.status(401).json({
        success: false,
        message: "OTP IS Invalid!"
      })
    }

    const existingUser = await User.findOne({ phone: phone.trim() });

    if (existingUser) {
      return res.status(200).json({
        success: true,
        message:
          `Welcome back! Logged in successfully.`,
      });
    }

    const user = await User.create({
      phone: phone.trim(),
    });

    return res.status(201).json({
      success: true,
      message: "Account created successfully.",
      user: sanitizeUser(user),
    });

  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({
        success: false,
        message: req.body?.verificationToken
          ? "This email or mobile is already registered. Please use different details."
          : "This phone number is already registered. Please use another number.",
      });
    }

    return sendServerError(res, error, "Create User Error");
  }
};

export const loginUser = async (req, res) => {
  try {
    const { phone, otp } = req.body;


    if (!phone || !otp) {
      return res.status(400).json({
        success: false,
        message: "phone and otp number are required.",
      });
    }

    if (!validateOTP(phone, otp)) {
      return res.status(401).json({
        success: false,
        message: "OTP IS Invalid!"
      })
    }

    const user = await User.findOne({ phone });

    if (!user) {
      return res.status(404).json({
        success: false,
        message:
          "No account was found with this phone number. Please sign up first.",
      });
    }

    if (user.status === "blocked") {
      return res.status(403).json({
        success: false,
        message:
          "Your account has been blocked. Please contact support for help.",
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
    if (error?.code?.startsWith?.("auth/")) {
      return res.status(401).json({
        success: false,
        message:
          "Your login token is invalid or expired. Please request a new OTP and try again.",
      });
    }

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

    console.log("OTP :", otpCode);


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

    const response = {
      otp: otpCode,
      status: "sent"
    }


    return res.status(200).json({
      success: true,
      message: "OTP SENT SUCCESSFULLY",
      data: response.data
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
    let registration;

    if (registrationToken) {
      registration = getRegistrationChallenge(registrationToken);
      if (!registration || registration.verified) {
        return res.status(410).json({ success: false, message: "This registration session has expired. Please start again." });
      }
    } else {
      const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
      const email = normalizeEmail(req.body?.email);
      const phone = typeof req.body?.phone === "string" ? req.body.phone.trim() : "";
      const password = req.body?.password;

      if (name.length < 2 || name.length > 80) {
        return res.status(400).json({ success: false, message: "Enter a name between 2 and 80 characters." });
      }
      if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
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
        User.findOne({ email: { $regex: `^${escapeRegex(email)}$`, $options: "i" } }).select("_id"),
      ]);
      if (phoneOwner) return res.status(409).json({ success: false, message: "This mobile number is already registered." });
      if (emailOwner) return res.status(409).json({ success: false, message: "This email is already registered." });

      registration = {
        token: crypto.randomBytes(32).toString("hex"),
        name,
        email,
        phone,
        password,
        verified: false,
        attempts: 0,
      };
    }

    registration.otp = generateOTP();
    registration.expiry = Date.now() + 5 * 60 * 1000;
    registration.verified = false;
    registration.attempts = 0;
    setRegistrationChallenge(registration);

    try {
      if (process.env.INFOBIP_BASE_URL && process.env.INFOBIP_API_KEY) {
        await sendSms(registration.phone, `Your AUREVE verification code is ${registration.otp}. It expires in 5 minutes.`);
      } else if (process.env.NODE_ENV === "production") {
        clearRegistrationChallenge(registration.token);
        return res.status(503).json({ success: false, message: "Mobile verification is temporarily unavailable." });
      } else {
        console.log("Registration OTP generated for local development.", { phone: registration.phone, otp: registration.otp });
      }
    } catch (error) {
      clearRegistrationChallenge(registration.token);
      console.error("Registration OTP delivery failed:", error?.message || error);
      return res.status(502).json({ success: false, message: "Could not send a verification code. Please try again." });
    }

    return res.status(200).json({
      success: true,
      message: "Verification code sent to your mobile.",
      registrationToken: registration.token,
    });
  } catch (error) {
    return sendServerError(res, error, "Send Registration OTP Error");
  }
};

export const verifyRegistrationOTP = async (req, res) => {
  try {
    const { registrationToken, otp } = req.body || {};
    if (!registrationToken || !/^\d{6}$/.test(String(otp || ""))) {
      return res.status(400).json({ success: false, message: "Enter the six-digit verification code." });
    }

    const registration = getRegistrationChallenge(registrationToken);
    if (!registration) {
      return res.status(410).json({ success: false, message: "This registration session has expired. Please request a new code." });
    }
    if (registration.verified) {
      return res.status(200).json({ success: true, message: "Mobile number already verified." });
    }
    if (registration.attempts >= 5) {
      clearRegistrationChallenge(registrationToken);
      return res.status(429).json({ success: false, message: "Too many incorrect codes. Please request a new code." });
    }
    if (registration.otp !== String(otp)) {
      registration.attempts += 1;
      setRegistrationChallenge(registration);
      return res.status(401).json({ success: false, message: "The verification code is incorrect." });
    }

    registration.verified = true;
    setRegistrationChallenge(registration);
    return res.status(200).json({ success: true, message: "Mobile number verified successfully." });
  } catch (error) {
    return sendServerError(res, error, "Verify Registration OTP Error");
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
