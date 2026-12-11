import crypto from "crypto";

export const OTP_LENGTH = 6;
export const OTP_TTL_MS = 5 * 60 * 1000;
export const OTP_RESEND_COOLDOWN_MS = 60 * 1000;
export const OTP_SEND_WINDOW_MS = 15 * 60 * 1000;
export const OTP_MAX_SENDS_PER_WINDOW = 5;
export const OTP_MAX_ATTEMPTS = 5;

export const generateEmailOtp = () =>
  crypto.randomInt(0, 1_000_000).toString().padStart(OTP_LENGTH, "0");

export const hashEmailOtp = ({ otp, email, purpose }) => {
  const secret = process.env.OTP_HASH_SECRET || process.env.JWT_SECRET;
  if (!secret) {
    throw new Error("JWT_SECRET is required to protect email verification codes.");
  }

  return crypto
    .createHmac("sha256", secret)
    .update(`${purpose}:${email}:${otp}`)
    .digest("hex");
};

export const hashRegistrationToken = (token) =>
  crypto.createHash("sha256").update(token).digest("hex");

export const secureHashEquals = (left, right) => {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const leftBuffer = Buffer.from(left, "hex");
  const rightBuffer = Buffer.from(right, "hex");
  return (
    leftBuffer.length === rightBuffer.length &&
    leftBuffer.length > 0 &&
    crypto.timingSafeEqual(leftBuffer, rightBuffer)
  );
};
