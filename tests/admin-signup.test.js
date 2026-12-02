process.env.JWT_SECRET = "test-jwt-secret";

jest.mock("../lib/firebaseAdmin", () => ({
  getCredential: jest.fn(),
  admin: { messaging: () => ({ send: jest.fn() }) },
}));
jest.mock("../lib/util/sendEmail", () => ({ sendEmail: jest.fn() }));
jest.mock("../lib/util/onboarding", () => ({
  sendWelcomeEmail: jest.fn().mockResolvedValue(),
  notifyAdminOnboarded: jest.fn().mockResolvedValue(),
}));
jest.mock("../lib/util/deliverNotification", () => ({
  notifyAdminAction: jest.fn(),
  notifyUser: jest.fn(),
}));
jest.mock("../config/passport", () => ({}));
jest.mock("bcrypt", () => ({ hash: jest.fn().mockResolvedValue("hashed") }));
jest.mock("../models/Customer", () => ({
  findOne: jest.fn(),
  exists: jest.fn(),
  create: jest.fn(),
}));
jest.mock("../models/tempUser", () => ({
  deleteOne: jest.fn().mockResolvedValue(),
  create: jest.fn().mockResolvedValue(),
  findOne: jest.fn(),
}));
jest.mock("../models/Notification", () => ({
  create: jest.fn().mockResolvedValue(),
  find: jest.fn().mockResolvedValue([]),
}));
jest.mock("../models/BlacklistedToken", () => ({}));
jest.mock("../models/Forget", () => ({}));

const Customer = require("../models/Customer");
const TempUser = require("../models/tempUser");
const { sendEmail } = require("../lib/util/sendEmail");
const { sendWelcomeEmail } = require("../lib/util/onboarding");
const {
  createAccount,
  verifyOTPAndCreateAccount,
} = require("../controllers/customer.controller");

const io = { emit: jest.fn(), to: jest.fn(() => ({ emit: jest.fn() })) };
const res = () => ({
  status: jest.fn().mockReturnThis(),
  send: jest.fn(),
  cookie: jest.fn(),
});
const body = (extra = {}) => ({
  first_name: "Ada",
  last_name: "Obi",
  email: "Ada@Example.com ",
  phone_number: "08031234567",
  password: "secret1",
  ...extra,
});

beforeEach(() => {
  jest.clearAllMocks();
  delete process.env.ADMIN_SIGNUP_CODE;
  Customer.findOne.mockResolvedValue(null);
  Customer.exists.mockResolvedValue(null);
});

describe("admin sign-up", () => {
  it("lets the very first admin sign up when no access code is configured", async () => {
    const r = res();
    await createAccount(io, { body: body({ role: 5000 }) }, r, jest.fn());
    expect(r.status).toHaveBeenCalledWith(200);
    expect(TempUser.create).toHaveBeenCalledWith(
      expect.objectContaining({ email: "ada@example.com", role: 5000 }),
    );
    expect(sendEmail).toHaveBeenCalled();
  });

  it("closes admin sign-up once an admin exists and no code is configured", async () => {
    Customer.exists.mockResolvedValue({ _id: "a1" });
    const r = res();
    await createAccount(io, { body: body({ role: 5000 }) }, r, jest.fn());
    expect(r.status).toHaveBeenCalledWith(403);
    expect(TempUser.create).not.toHaveBeenCalled();
  });

  it("requires the matching admin_code when ADMIN_SIGNUP_CODE is set", async () => {
    process.env.ADMIN_SIGNUP_CODE = "letmein-123";

    let r = res();
    await createAccount(io, { body: body({ role: 5000 }) }, r, jest.fn());
    expect(r.status).toHaveBeenCalledWith(403);

    r = res();
    await createAccount(
      io,
      { body: body({ role: 5000, admin_code: "wrong-code!" }) },
      r,
      jest.fn(),
    );
    expect(r.status).toHaveBeenCalledWith(403);
    expect(TempUser.create).not.toHaveBeenCalled();

    r = res();
    await createAccount(
      io,
      { body: body({ role: "5000", admin_code: "letmein-123" }) },
      r,
      jest.fn(),
    );
    expect(r.status).toHaveBeenCalledWith(200);
    expect(TempUser.create).toHaveBeenCalledTimes(1);
  });

  it("rejects unknown roles and never checks the admin code for customers", async () => {
    let r = res();
    await createAccount(io, { body: body({ role: 9999 }) }, r, jest.fn());
    expect(r.status).toHaveBeenCalledWith(400);

    r = res();
    await createAccount(io, { body: body() }, r, jest.fn());
    expect(r.status).toHaveBeenCalledWith(200);
    expect(TempUser.create).toHaveBeenCalledWith(
      expect.objectContaining({ role: 2001 }),
    );
  });

  it("does not send the shopper welcome email to a newly verified admin", async () => {
    TempUser.findOne.mockResolvedValue({
      first_name: "Ada",
      last_name: "Obi",
      phone_number: "08031234567",
      email: "ada@example.com",
      password: "hashed",
      role: "5000",
      otp: "123456",
      otpExpires: new Date(Date.now() + 60000),
    });
    Customer.create.mockResolvedValue({
      _id: "u1",
      role: 5000,
      first_name: "Ada",
      email: "ada@example.com",
      toObject: () => ({ _id: "u1", role: 5000, password: "x" }),
    });
    const r = res();
    await verifyOTPAndCreateAccount(
      io,
      { body: { email: "ADA@example.com", otp: "123456" }, headers: {}, query: {} },
      r,
      jest.fn(),
    );
    expect(r.status).toHaveBeenCalledWith(201);
    expect(sendWelcomeEmail).not.toHaveBeenCalled();
    expect(r.cookie).toHaveBeenCalled();
  });
});
