import mongoose from "mongoose";

const emailOtpChallengeSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    purpose: {
      type: String,
      enum: ["signup", "login"],
      required: true,
    },
    otpHash: {
      type: String,
      required: true,
      select: false,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    attempts: {
      type: Number,
      default: 0,
    },
    lastSentAt: {
      type: Date,
      required: true,
    },
    windowStartedAt: {
      type: Date,
      required: true,
    },
    sendCount: {
      type: Number,
      default: 1,
    },
    registrationTokenHash: {
      type: String,
      select: false,
    },
    name: {
      type: String,
      select: false,
    },
    phone: {
      type: String,
      select: false,
    },
    passwordHash: {
      type: String,
      select: false,
    },
    verifiedAt: Date,
    consumedAt: Date,
  },
  { timestamps: true },
);

emailOtpChallengeSchema.index({ email: 1, purpose: 1 }, { unique: true });
emailOtpChallengeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const EmailOtpChallenge = mongoose.model(
  "EmailOtpChallenge",
  emailOtpChallengeSchema,
);
