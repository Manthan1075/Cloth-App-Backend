import assert from "node:assert/strict";
import test from "node:test";
import {
  createUser,
  issueEmailOtp,
  loginUser,
  verifyRegistrationOTP,
} from "../src/controllers/user.controller.js";
import { EmailOtpChallenge } from "../src/models/emailOtpChallenge.model.js";
import { User } from "../src/models/user.model.js";
import { otpSendRateLimit } from "../src/middleware/otpRateLimit.middleware.js";
import {
  generateEmailOtp,
  hashEmailOtp,
  hashRegistrationToken,
  secureHashEquals,
} from "../src/utils/emailOtp.js";
import { emailVerificationOTPTemplate } from "../src/utils/emailTemplate.js";

const setTestSecret = (t) => {
  const previousJwtSecret = process.env.JWT_SECRET;
  const previousOtpSecret = process.env.OTP_HASH_SECRET;
  process.env.JWT_SECRET = "email-otp-test-secret";
  delete process.env.OTP_HASH_SECRET;
  t.after(() => {
    if (previousJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousJwtSecret;
    if (previousOtpSecret === undefined) delete process.env.OTP_HASH_SECRET;
    else process.env.OTP_HASH_SECRET = previousOtpSecret;
  });
};

const makeQuery = (value) => {
  const query = Promise.resolve(value);
  query.select = () => query;
  return query;
};

const matches = (document, filter) => Object.entries(filter).every(([key, expected]) => {
  const actual = document[key];
  if (expected && typeof expected === "object" && !(expected instanceof Date)) {
    if ("$gt" in expected && !(actual > expected.$gt)) return false;
    if ("$lt" in expected && !(actual < expected.$lt)) return false;
    if ("$ne" in expected && actual === expected.$ne) return false;
    if ("$exists" in expected && Boolean(actual !== undefined) !== expected.$exists) return false;
    return true;
  }
  return actual === expected;
});

const installChallengeStore = (t) => {
  const original = {
    findOne: EmailOtpChallenge.findOne,
    findOneAndUpdate: EmailOtpChallenge.findOneAndUpdate,
    create: EmailOtpChallenge.create,
    deleteOne: EmailOtpChallenge.deleteOne,
  };
  const documents = [];
  let nextId = 1;

  EmailOtpChallenge.findOne = (filter) =>
    makeQuery(documents.find((document) => matches(document, filter)) || null);
  EmailOtpChallenge.findOneAndUpdate = (filter, update) => {
    const document = documents.find((candidate) => matches(candidate, filter));
    if (!document) return makeQuery(null);
    for (const [key, value] of Object.entries(update.$set || {})) document[key] = value;
    for (const key of Object.keys(update.$unset || {})) delete document[key];
    for (const [key, value] of Object.entries(update.$inc || {})) document[key] = (document[key] || 0) + value;
    return makeQuery({ ...document });
  };
  EmailOtpChallenge.create = async (data) => {
    const document = { ...data, _id: `challenge-${nextId++}` };
    documents.push(document);
    return { ...document };
  };
  EmailOtpChallenge.deleteOne = async (filter) => {
    const index = documents.findIndex((document) => matches(document, filter));
    if (index >= 0) documents.splice(index, 1);
    return { deletedCount: index >= 0 ? 1 : 0 };
  };

  t.after(() => Object.assign(EmailOtpChallenge, original));
  return documents;
};

const createResponse = () => ({
  statusCode: 200,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
  cookie(name, value) {
    this.cookieValue = { name, value };
  },
});

test("email OTPs are cryptographically random six-digit codes and HMAC-bound", (t) => {
  setTestSecret(t);
  const otp = generateEmailOtp();
  assert.match(otp, /^\d{6}$/);
  const digest = hashEmailOtp({ otp, email: "aurelia@example.test", purpose: "signup" });
  assert.equal(digest.length, 64);
  assert.equal(
    secureHashEquals(digest, hashEmailOtp({ otp, email: "aurelia@example.test", purpose: "signup" })),
    true,
  );
  assert.equal(
    secureHashEquals(digest, hashEmailOtp({ otp, email: "other@example.test", purpose: "signup" })),
    false,
  );
  assert.equal(
    secureHashEquals(digest, hashEmailOtp({ otp, email: "aurelia@example.test", purpose: "login" })),
    false,
  );
});

test("signup stores only a hashed OTP, verifies it once, creates the account, and returns a JWT", async (t) => {
  setTestSecret(t);
  const documents = installChallengeStore(t);
  const messages = [];
  const pendingRegistration = {
    name: "Aurelia Example",
    phone: "9876543210",
    passwordHash: "bcrypt-hash-of-password",
  };
  const issueResult = await issueEmailOtp({
    email: "aurelia@example.test",
    purpose: "signup",
    pendingRegistration,
    sendEmailFn: async (message) => {
      messages.push(message);
      return { success: true };
    },
  });
  const otp = messages[0].data.otp;
  const storedChallenge = documents[0];

  assert.match(otp, /^\d{6}$/);
  assert.equal(issueResult.otp, undefined);
  assert.equal(storedChallenge.otp, undefined);
  assert.notEqual(storedChallenge.otpHash, otp);
  assert.equal(storedChallenge.email, "aurelia@example.test");
  assert.equal(storedChallenge.passwordHash, pendingRegistration.passwordHash);
  assert.equal(messages[0].subject, "Your Email Verification Code");
  assert.equal(messages[0].to, "aurelia@example.test");

  const verifyResponse = createResponse();
  await verifyRegistrationOTP({
    body: { registrationToken: issueResult.registrationToken, otp },
  }, verifyResponse);
  assert.equal(verifyResponse.statusCode, 200);
  assert.equal(storedChallenge.otpHash, undefined);
  assert.ok(storedChallenge.verifiedAt);

  const reuseResponse = createResponse();
  await verifyRegistrationOTP({
    body: { registrationToken: issueResult.registrationToken, otp },
  }, reuseResponse);
  assert.equal(reuseResponse.statusCode, 410);

  const originalUserFindOne = User.findOne;
  const originalUserCreate = User.create;
  let createdUserData;
  User.findOne = () => makeQuery(null);
  User.create = async (data) => {
    createdUserData = data;
    return {
      ...data,
      _id: "user-1",
      status: "active",
      role: "customer",
      toObject() { return { ...this }; },
    };
  };
  t.after(() => {
    User.findOne = originalUserFindOne;
    User.create = originalUserCreate;
  });

  const createUserResponse = createResponse();
  await createUser({
    body: { verificationToken: issueResult.registrationToken },
  }, createUserResponse);
  assert.equal(createUserResponse.statusCode, 201);
  assert.equal(createdUserData.password, pendingRegistration.passwordHash);
  assert.equal(createdUserData.phone, pendingRegistration.phone);
  assert.equal(createUserResponse.body.user.password, undefined);
  assert.ok(createUserResponse.body.token);
  assert.equal(createUserResponse.cookieValue.name, "token");
  assert.ok(storedChallenge.consumedAt);
  assert.equal(
    hashRegistrationToken(issueResult.registrationToken),
    storedChallenge.registrationTokenHash,
  );
});

test("login verification rejects wrong codes after five tries and rejects expired codes", async (t) => {
  setTestSecret(t);
  const documents = installChallengeStore(t);
  const messages = [];
  const email = "login@example.test";
  await issueEmailOtp({
    email,
    purpose: "login",
    sendEmailFn: async (message) => {
      messages.push(message);
      return { success: true };
    },
  });
  const correctOtp = messages[0].data.otp;
  const incorrectOtp = correctOtp === "000000" ? "000001" : "000000";

  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const response = createResponse();
    await loginUser({ body: { email, otp: incorrectOtp } }, response);
    assert.equal(response.statusCode, attempt < 5 ? 401 : 429);
  }
  assert.equal(documents[0].attempts, 5);

  const expired = await issueEmailOtp({
    email: "expired@example.test",
    purpose: "login",
    sendEmailFn: async () => ({ success: true }),
  });
  assert.equal(expired.otp, undefined);
  const expiredChallenge = documents.find((item) => item.email === "expired@example.test");
  expiredChallenge.expiresAt = new Date(Date.now() - 1000);
  const expiredResponse = createResponse();
  await loginUser({ body: { email: "expired@example.test", otp: "123456" } }, expiredResponse);
  assert.equal(expiredResponse.statusCode, 410);
});

test("resend cooldown is enforced and reissuing an OTP replaces its hash", async (t) => {
  setTestSecret(t);
  const documents = installChallengeStore(t);
  const sentCodes = [];
  const start = new Date("2026-12-11T00:00:00.000Z");
  const sendEmailFn = async ({ data }) => {
    sentCodes.push(data.otp);
    return { success: true };
  };
  const first = await issueEmailOtp({
    email: "resend@example.test",
    purpose: "login",
    sendEmailFn,
    nowProvider: () => start,
  });
  const originalHash = documents[0].otpHash;
  await assert.rejects(
    issueEmailOtp({
      email: "resend@example.test",
      purpose: "login",
      sendEmailFn,
      nowProvider: () => start,
    }),
    (error) => error.statusCode === 429 && error.retryAfterSeconds === 60,
  );

  await issueEmailOtp({
    email: "resend@example.test",
    purpose: "login",
    sendEmailFn,
    nowProvider: () => new Date(start.getTime() + 61_000),
  });
  assert.equal(first.registrationToken, undefined);
  assert.equal(sentCodes.length, 2);
  assert.notEqual(documents[0].otpHash, originalHash);
  assert.equal(documents[0].sendCount, 2);
});

test("per-email send limits and the OTP request rate limiter reject excessive requests", async (t) => {
  setTestSecret(t);
  const documents = installChallengeStore(t);
  const start = new Date("2026-12-11T00:00:00.000Z");
  const sendEmailFn = async () => ({ success: true });

  for (let send = 0; send < 5; send += 1) {
    await issueEmailOtp({
      email: "limited@example.test",
      purpose: "login",
      sendEmailFn,
      nowProvider: () => new Date(start.getTime() + send * 60_000),
    });
  }
  assert.equal(documents[0].sendCount, 5);
  await assert.rejects(
    issueEmailOtp({
      email: "limited@example.test",
      purpose: "login",
      sendEmailFn,
      nowProvider: () => new Date(start.getTime() + 5 * 60_000),
    }),
    (error) => error.statusCode === 429,
  );

  let allowedRequests = 0;
  let blockedResponse;
  const ip = `email-otp-test-${Date.now()}`;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const response = {
      status(code) { this.statusCode = code; return this; },
      set(name, value) { this.headers = { ...this.headers, [name]: value }; },
      json(body) { this.body = body; return this; },
    };
    otpSendRateLimit({ ip }, response, () => { allowedRequests += 1; });
    if (attempt === 5) blockedResponse = response;
  }
  assert.equal(allowedRequests, 5);
  assert.equal(blockedResponse.statusCode, 429);
  assert.ok(Number(blockedResponse.headers["Retry-After"]) > 0);
});

test("verification email uses the brand, expiration copy, and safely escapes the displayed code", () => {
  const html = emailVerificationOTPTemplate({ otp: "<12345" });
  assert.match(html, /A U R E V E/);
  assert.match(html, /expires in <strong>5 minutes<\/strong>/);
  assert.match(html, /never share this code/i);
  assert.match(html, /&lt;12345/);
  assert.doesNotMatch(html, /<12345/);
});
