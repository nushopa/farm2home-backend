process.env.JWT_SECRET = "test-jwt-secret";
jest.mock("../lib/firebaseAdmin", () => ({ getCredential: jest.fn(), admin: { messaging: () => ({ send: jest.fn() }) } }));
jest.mock("../lib/util/sendEmail", () => ({ sendEmail: jest.fn() }));
jest.mock("../lib/util/onboarding", () => ({ sendWelcomeEmail: jest.fn().mockResolvedValue(), notifyAdminOnboarded: jest.fn().mockResolvedValue() }));
jest.mock("../lib/util/deliverNotification", () => ({ notifyAdminAction: jest.fn(), notifyUser: jest.fn() }));
jest.mock("../config/passport", () => ({}));
jest.mock("bcrypt", () => ({ hash: jest.fn().mockResolvedValue("hashed"), compare: jest.fn() }));
jest.mock("../models/Customer", () => ({ findOne: jest.fn(), find: jest.fn(), exists: jest.fn(), create: jest.fn() }));
jest.mock("../models/tempUser", () => ({ deleteOne: jest.fn().mockResolvedValue(), create: jest.fn().mockResolvedValue(), findOne: jest.fn() }));
jest.mock("../models/Notification", () => ({ create: jest.fn().mockResolvedValue(), find: jest.fn().mockResolvedValue([]) }));
jest.mock("../models/BlacklistedToken", () => ({}));
jest.mock("../models/Forget", () => ({}));
jest.mock("../lib/referral", () => ({
  generateUniqueCode: jest.fn().mockResolvedValue("NSHAAA111"),
  findReferrerByCode: jest.fn(),
  attachReferral: jest.fn().mockResolvedValue({}),
}));

const bcrypt = require("bcrypt");
const Customer = require("../models/Customer");
const TempUser = require("../models/tempUser");
const referral = require("../lib/referral");
const { loginUser, createAccount, verifyOTPAndCreateAccount } = require("../controllers/customer.controller");

const io = { emit: jest.fn(), to: jest.fn(() => ({ emit: jest.fn() })) };
const res = () => ({ status: jest.fn().mockReturnThis(), send: jest.fn(), cookie: jest.fn() });
const user = (extra = {}) => ({ _id: "U1", role: 2001, password: "hash", _doc: { _id: "U1", email: "a@b.com", password: "hash" }, ...extra });
const signup = (extra = {}) => ({ first_name: "Ada", last_name: "Obi", email: "ada@example.com", phone_number: "08031234567", password: "secret1", role: 2001, ...extra });

beforeEach(() => {
  jest.clearAllMocks();
  Customer.findOne.mockResolvedValue(null);
  Customer.find.mockReturnValue({ limit: async () => [] });
  Customer.exists.mockResolvedValue(null);
  bcrypt.compare.mockResolvedValue(true);
});

describe("login with email OR phone number", () => {
  it("logs in by email", async () => {
    Customer.findOne.mockResolvedValue(user());
    const r = res();
    await loginUser({ body: { identifier: "A@B.com", password: "x" }, headers: {} }, r, jest.fn());
    expect(Customer.findOne).toHaveBeenCalledWith({ email: "a@b.com" });
    expect(r.status).toHaveBeenCalledWith(200);
  });

  it.each(["08031234567", "+234 803 123 4567", "2348031234567"])("logs in by phone written as %s", async (p) => {
    Customer.find.mockReturnValue({ limit: async () => [user()] });
    const r = res();
    await loginUser({ body: { identifier: p, password: "x" }, headers: {} }, r, jest.fn());
    const q = Customer.find.mock.calls[0][0];
    expect(q.$or[0]).toEqual({ phone_normalized: "+2348031234567" });
    expect(q.$or[1].phone_number.$in).toContain("08031234567");
    expect(r.status).toHaveBeenCalledWith(200);
  });

  it("still accepts the old `email` field", async () => {
    Customer.findOne.mockResolvedValue(user());
    const r = res();
    await loginUser({ body: { email: "a@b.com", password: "x" }, headers: {} }, r, jest.fn());
    expect(r.status).toHaveBeenCalledWith(200);
  });

  it("rejects a wrong password, an unknown phone, and a Google-only account", async () => {
    bcrypt.compare.mockResolvedValue(false);
    Customer.find.mockReturnValue({ limit: async () => [user()] });
    let r = res();
    await loginUser({ body: { identifier: "08031234567", password: "bad" }, headers: {} }, r, jest.fn());
    expect(r.status).toHaveBeenCalledWith(401);

    Customer.find.mockReturnValue({ limit: async () => [] });
    r = res();
    await loginUser({ body: { identifier: "08031234567", password: "x" }, headers: {} }, r, jest.fn());
    expect(r.status).toHaveBeenCalledWith(401);

    Customer.findOne.mockResolvedValue(user({ password: undefined }));
    r = res();
    await loginUser({ body: { identifier: "a@b.com", password: "x" }, headers: {} }, r, jest.fn());
    expect(r.status).toHaveBeenCalledWith(401);
  });

  it("requires both fields and never throws on garbage phone input", async () => {
    let r = res();
    await loginUser({ body: { identifier: "", password: "x" }, headers: {} }, r, jest.fn());
    expect(r.status).toHaveBeenCalledWith(400);
    r = res();
    await loginUser({ body: { identifier: "not a phone", password: "x" }, headers: {} }, r, jest.fn());
    expect(r.status).toHaveBeenCalledWith(401);
  });
});

describe("sign-up: one account per phone number", () => {
  it("rejects a phone number already registered, however it is written", async () => {
    Customer.exists.mockResolvedValue({ _id: "U1" });
    const r = res();
    await createAccount(io, { body: signup({ phone_number: "+234 803 123 4567" }) }, r, jest.fn());
    expect(Customer.exists).toHaveBeenCalledWith({ phone_normalized: "+2348031234567" });
    expect(r.status).toHaveBeenCalledWith(409);
    expect(TempUser.create).not.toHaveBeenCalled();
  });

  it("requires a valid phone number for customers", async () => {
    let r = res();
    await createAccount(io, { body: signup({ phone_number: "" }) }, r, jest.fn());
    expect(r.status).toHaveBeenCalledWith(400);
    r = res();
    await createAccount(io, { body: signup({ phone_number: "0800" }) }, r, jest.fn());
    expect(r.status).toHaveBeenCalledWith(400);
  });

  it("stores the canonical number on the pending signup", async () => {
    const r = res();
    await createAccount(io, { body: signup({ phone_number: "0803 123 4567" }) }, r, jest.fn());
    expect(r.status).toHaveBeenCalledWith(200);
    expect(TempUser.create).toHaveBeenCalledWith(expect.objectContaining({ phone_number: "+2348031234567", phone_normalized: "+2348031234567" }));
  });

  it("catches a number taken while the OTP was pending", async () => {
    TempUser.findOne.mockResolvedValue({ ...signup(), phone_normalized: "+2348031234567", otp: "123456", otpExpires: new Date(Date.now() + 60000) });
    Customer.exists.mockResolvedValue({ _id: "U9" });
    const r = res();
    await verifyOTPAndCreateAccount(io, { body: { email: "ada@example.com", otp: "123456" }, headers: {} }, r, jest.fn());
    expect(r.status).toHaveBeenCalledWith(409);
    expect(Customer.create).not.toHaveBeenCalled();
  });

  it("maps a duplicate-key race on the unique index to a friendly 409", async () => {
    TempUser.findOne.mockResolvedValue({ ...signup(), phone_normalized: "+2348031234567", otp: "123456", otpExpires: new Date(Date.now() + 60000) });
    Customer.create.mockRejectedValue({ code: 11000, keyPattern: { phone_normalized: 1 } });
    const r = res();
    await verifyOTPAndCreateAccount(io, { body: { email: "ada@example.com", otp: "123456" }, headers: {} }, r, jest.fn());
    expect(r.status).toHaveBeenCalledWith(409);
  });
});

describe("sign-up with a referral code", () => {
  it("rejects an invalid code up front", async () => {
    referral.findReferrerByCode.mockResolvedValue(null);
    const r = res();
    await createAccount(io, { body: signup({ referral_code: "NOPE" }) }, r, jest.fn());
    expect(r.status).toHaveBeenCalledWith(400);
    expect(TempUser.create).not.toHaveBeenCalled();
  });

  it("keeps a valid code, then links the new customer after OTP verification", async () => {
    referral.findReferrerByCode.mockResolvedValue({ _id: "R1" });
    let r = res();
    await createAccount(io, { body: signup({ referral_code: " nshabc123 " }) }, r, jest.fn());
    expect(TempUser.create).toHaveBeenCalledWith(expect.objectContaining({ referral_code: "NSHABC123" }));

    TempUser.findOne.mockResolvedValue({ ...signup(), phone_normalized: "+2348031234567", referral_code: "NSHABC123", otp: "123456", otpExpires: new Date(Date.now() + 60000) });
    Customer.create.mockResolvedValue({ _id: "NEW1", role: 2001, _doc: { _id: "NEW1" } });
    r = res();
    await verifyOTPAndCreateAccount(io, { body: { email: "ada@example.com", otp: "123456" }, headers: {} }, r, jest.fn());
    expect(Customer.create).toHaveBeenCalledWith(expect.objectContaining({ referral_code: "NSHAAA111" }));
    expect(referral.attachReferral).toHaveBeenCalledWith({ referredId: "NEW1", referrer: { _id: "R1" }, code: "NSHABC123" });
  });
});
