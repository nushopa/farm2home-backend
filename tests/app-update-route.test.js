jest.mock("../lib/firebaseAdmin", () => {
  const messaging = {
    send: jest.fn().mockResolvedValue("mock-message-id"),
    sendEachForMulticast: jest
      .fn()
      .mockResolvedValue({ successCount: 0, failureCount: 0, responses: [] }),
    sendEach: jest
      .fn()
      .mockResolvedValue({ successCount: 0, failureCount: 0, responses: [] }),
  };
  return { admin: { messaging: () => messaging }, messaging };
});

jest.mock("../models/AppUpdatePolicy", () => ({
  findOne: jest.fn(),
  findOneAndUpdate: jest.fn(),
}));

process.env.GOOGLE_CLIENT_ID = "test-client-id";
process.env.GOOGLE_CLIENT_SECRET = "test-client-secret";
process.env.BACKEND_URL = "http://localhost:3000";
process.env.JWT_SECRET = "test-jwt-secret";

const request = require("supertest");
const { app } = require("../server");
const AppUpdatePolicy = require("../models/AppUpdatePolicy");

beforeEach(() => {
  jest.clearAllMocks();
  AppUpdatePolicy.findOne.mockReturnValue({
    lean: jest.fn().mockResolvedValue(null),
  });
});

describe("app update policy routes", () => {
  test("GET /app/update-policy is public and reports whether this version must update", async () => {
    const response = await request(app).get(
      "/app/update-policy?platform=android&version=1.0.0",
    );

    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toMatchObject({
      force_update: false,
      update_required: false,
      platform: "android",
      current_version: "1.0.0",
    });
  });

  test("PATCH /app/update-policy requires an admin session", async () => {
    const response = await request(app)
      .patch("/app/update-policy")
      .send({ force_update: true, minimum_version: "1.2.0" });

    expect(response.status).toBe(401);
    expect(AppUpdatePolicy.findOneAndUpdate).not.toHaveBeenCalled();
  });
});
