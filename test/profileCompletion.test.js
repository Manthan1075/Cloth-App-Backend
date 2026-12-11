import assert from "node:assert/strict";
import test from "node:test";
import {
  sendRegistrationOTP,
  updateCustomerProfile,
} from "../src/controllers/user.controller.js";
import { User } from "../src/models/user.model.js";

const customerId = "64b64c2f8f73f6a5a5a5a5a5";

const createCustomer = () => ({
  _id: customerId,
  role: "customer",
  status: "active",
  name: "Existing Customer",
  email: "existing@example.test",
  phone: "9876543210",
  password: "hashed-password-value",
  address: {
    address: "4 Old Street",
    city: "Pune",
    state: "Maharashtra",
    pincode: "411001",
  },
  gender: "",
  dateOfBirth: null,
  alternatePhone: "",
  profileCompletedAt: null,
  saveCalls: 0,
  async save() {
    this.saveCalls += 1;
  },
  toObject() {
    const { save, saveCalls, toObject, ...data } = this;
    return data;
  },
});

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
});

const validPayload = (overrides = {}) => ({
  name: "Aurelia Example",
  email: "aurelia@example.test",
  gender: "female",
  dateOfBirth: "1992-04-06",
  alternatePhone: "9123456780",
  address: {
    address: "12 Garden Road",
    city: "Mumbai",
    state: "Maharashtra",
    pincode: "400001",
  },
  ...overrides,
});

const mockUserModel = (t, customer, { duplicateEmail = false } = {}) => {
  const originalFindById = User.findById;
  const originalFindOne = User.findOne;
  User.findById = async () => customer;
  User.findOne = () => ({ select: async () => duplicateEmail ? { _id: "64b64c2f8f73f6a5a5a5a5a6" } : null });
  t.after(() => {
    User.findById = originalFindById;
    User.findOne = originalFindOne;
  });
};

test("profile update saves allowed fields while keeping verified and privileged fields unchanged", async (t) => {
  const customer = createCustomer();
  mockUserModel(t, customer);
  const req = {
    user: { _id: customerId, role: "customer" },
    body: {
      ...validPayload(),
      phone: "6000000000",
      role: "admin",
      password: "attacker-controlled-password",
      status: "blocked",
      profileCompletedAt: "2000-01-01T00:00:00.000Z",
    },
  };
  const res = createResponse();

  await updateCustomerProfile(req, res);

  assert.equal(res.statusCode, 200);
  assert.equal(customer.saveCalls, 1);
  assert.equal(customer.name, "Aurelia Example");
  assert.equal(customer.email, "aurelia@example.test");
  assert.equal(customer.gender, "female");
  assert.equal(customer.alternatePhone, "9123456780");
  assert.equal(customer.address.city, "Mumbai");
  assert.equal(customer.phone, "9876543210");
  assert.equal(customer.role, "customer");
  assert.equal(customer.status, "active");
  assert.equal(customer.password, "hashed-password-value");
  assert.ok(customer.profileCompletedAt instanceof Date);
  assert.equal(res.body.user.password, undefined);
});

test("duplicate email returns a conflict without saving profile changes", async (t) => {
  const customer = createCustomer();
  mockUserModel(t, customer, { duplicateEmail: true });
  const res = createResponse();

  await updateCustomerProfile({
    user: { _id: customerId, role: "customer" },
    body: validPayload(),
  }, res);

  assert.equal(res.statusCode, 409);
  assert.equal(customer.saveCalls, 0);
});

test("invalid profile values are rejected without saving", async (t) => {
  const customer = createCustomer();
  mockUserModel(t, customer);
  const invalidPayloads = [
    validPayload({ email: "not-an-email" }),
    validPayload({ gender: "not-a-supported-option" }),
    validPayload({ dateOfBirth: "2035-02-01" }),
    validPayload({ alternatePhone: "123" }),
    validPayload({ alternatePhone: customer.phone }),
    validPayload({ address: { pincode: "12" } }),
  ];

  for (const body of invalidPayloads) {
    const res = createResponse();
    await updateCustomerProfile({ user: { _id: customerId, role: "customer" }, body }, res);
    assert.equal(res.statusCode, 400);
  }
  assert.equal(customer.saveCalls, 0);
});

test("profile endpoint rejects missing and non-customer authentication", async (t) => {
  const customer = createCustomer();
  mockUserModel(t, customer);

  const unauthenticated = createResponse();
  await updateCustomerProfile({ user: null, body: validPayload() }, unauthenticated);
  assert.equal(unauthenticated.statusCode, 401);

  const admin = createResponse();
  await updateCustomerProfile({ user: { _id: customerId, role: "admin" }, body: validPayload() }, admin);
  assert.equal(admin.statusCode, 403);
  assert.equal(customer.saveCalls, 0);
});

test("registration rejects duplicate email before sending a verification code", async (t) => {
  const previousNodeEnv = process.env.NODE_ENV;
  const previousInfobipUrl = process.env.INFOBIP_BASE_URL;
  const previousInfobipKey = process.env.INFOBIP_API_KEY;
  process.env.NODE_ENV = "test";
  delete process.env.INFOBIP_BASE_URL;
  delete process.env.INFOBIP_API_KEY;

  const originalFindOne = User.findOne;
  User.findOne = (filter) => {
    const result = filter.phone ? null : { _id: "64b64c2f8f73f6a5a5a5a5a6" };
    const query = Promise.resolve(result);
    query.select = () => query;
    return query;
  };
  t.after(() => {
    User.findOne = originalFindOne;
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
    if (previousInfobipUrl === undefined) delete process.env.INFOBIP_BASE_URL;
    else process.env.INFOBIP_BASE_URL = previousInfobipUrl;
    if (previousInfobipKey === undefined) delete process.env.INFOBIP_API_KEY;
    else process.env.INFOBIP_API_KEY = previousInfobipKey;
  });

  const res = createResponse();
  await sendRegistrationOTP({
    body: {
      name: "Aurelia Example",
      email: "duplicate@example.test",
      password: "secure-password-123",
      phone: "9876543210",
    },
  }, res);

  assert.equal(res.statusCode, 409);
  assert.match(res.body.message, /email is already registered/i);
});
