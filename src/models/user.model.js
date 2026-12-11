import mongoose from "mongoose";

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      trim: true,
    },

    phone: {
      type: String,
      required: true,
      unique: true,
    },

    email: {
      type: String,
      unique: true,
      sparse: true,
      lowercase: true,
      trim: true,
    },

    gender: {
      type: String,
      enum: ["female", "male",""],
      default: "",
    },

    dateOfBirth: {
      type: Date,
      default: null,
    },

    alternatePhone: {
      type: String,
      trim: true,
      default: "",
    },

    profileCompletedAt: {
      type: Date,
      default: null,
    },

    profileCompletionRequired: {
      type: Boolean,
      default: false,
    },

    password: {
      type: String,
    },

    avatar: {
      type: String,
    },

    address: {
      address: {
        type: String,
      },

      city: {
        type: String,
      },

      state: {
        type: String,
      },

      pincode: {
        type: String,
      },
    },

    status: {
      type: String,
      enum: ["active", "blocked"],
      default: "active",
    },

    lastLogin: {
      type: Date,
    },

    role: {
      type: String,
      enum: ["customer", "admin"],
      default: "customer",
    },
  },
  { timestamps: true },
);

export const User = mongoose.model("User", userSchema);
