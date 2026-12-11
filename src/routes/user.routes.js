import { Router } from "express";
import {
  createUser,
  sendRegistrationOTP,
  verifyRegistrationOTP,
  sendLoginEmailOTP,
  loginUser,
  logoutUser,
  loginAdmin,
  editUser,
  updateCustomerProfile,
  getUser,
  verifyPhoneForLogin,
  getAllUsers,
  toggleBlock,
  changeAdminPassword,
  forgetPassword,
  resetPassword,
  sendOTPToPhone,
  createAdmin,
} from "../controllers/user.controller.js";
import { otpSendRateLimit } from "../middleware/otpRateLimit.middleware.js";
import { authMiddleware } from "../middleware/auth.middleware.js";
import { adminAuthMiddleware } from "../middleware/adminAuth.middleware.js";
import { upload } from "../middleware/multer.middleware.js";

const router = Router();

// User Routes
router.post("/create-user", createUser);
router.post("/register/send-otp", otpSendRateLimit, sendRegistrationOTP);
router.post("/register/verify-otp", verifyRegistrationOTP);
router.post("/login/send-otp", otpSendRateLimit, sendLoginEmailOTP);
router.post("/login", loginUser);
router.post("/logout", logoutUser);
router.post("/verify-phone", verifyPhoneForLogin);
router.put("/profile", authMiddleware, updateCustomerProfile);
router.put("/edit-user/:id", authMiddleware, upload.single("avatar"), editUser);
router.get("/get/:id", getUser);
router.get("/get", authMiddleware, getUser);
router.post("/send-otp", sendOTPToPhone);

// Admin Routes
router.post("/create-admin", createAdmin);
router.post("/login-admin", loginAdmin);
router.get("/get-all", adminAuthMiddleware, getAllUsers);
router.patch("/toggle-block/:id", adminAuthMiddleware, toggleBlock);
router.post("/change-admin-password", adminAuthMiddleware, changeAdminPassword);
router.post("/forget-password", forgetPassword);
router.post("/reset-password/:resetToken", resetPassword);

export default router;
