process.env.JWT_SECRET = "test-jwt-secret";

jest.mock("../lib/firebaseAdmin", () => ({
  getCredential: jest.fn(),
  admin: { messaging: () => ({ send: jest.fn() }) },
}));
jest.mock("../lib/util/sendPush", () => ({ sendPushNotification: jest.fn() }));
jest.mock("../lib/util/deliverNotification", () => ({
  sendNotificationEmail: jest.fn(),
  emailAllUsers: jest.fn(),
}));
jest.mock("../models/Customer", () => ({}));
jest.mock("../models/Notification", () => ({
  find: jest.fn(),
  countDocuments: jest.fn(),
  findOneAndUpdate: jest.fn(),
  updateMany: jest.fn(),
}));
jest.mock("../models/BlacklistedToken", () => ({ findOne: jest.fn() }));

const jwt = require("jsonwebtoken");
const Notification = require("../models/Notification");
const BlacklistedToken = require("../models/BlacklistedToken");
const {
  getAdminNotifications,
  markAdminNotificationRead,
  markAllAdminNotificationsRead,
} = require("../controllers/notification.controller");
const {
  adminFeedFilter,
  emitAdminNotification,
  SHARED_ADMIN_CATEGORIES,
} = require("../lib/util/adminNotifications");
const { authenticateAdminSocket } = require("../lib/util/socketAuth");

const ADMIN = "64b000000000000000000001";
const OTHER = "64b000000000000000000002";
const res = () => ({ status: jest.fn().mockReturnThis(), send: jest.fn() });

beforeEach(() => jest.clearAllMocks());

describe("admin feed", () => {
  it("only matches the admin's own and shared admin notifications", () => {
    const filter = adminFeedFilter(ADMIN);
    expect(filter.$or[0]).toEqual({ recipient_role: 5000, recipient_id: ADMIN });
    expect(filter.$or[1]).toMatchObject({
      recipient_id: null,
      customer_id: null,
      category: { $in: SHARED_ADMIN_CATEGORIES },
    });
    // customer-facing categories are not shared with admins
    expect(SHARED_ADMIN_CATEGORIES).not.toContain("marketing");
    expect(SHARED_ADMIN_CATEGORIES).not.toContain("order_placed");
  });

  it("returns notifications with a per-admin read flag and the unread count", async () => {
    const chain = {
      sort: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([
        { _id: "n1", title: "A", read_by: [ADMIN] },
        { _id: "n2", title: "B", read_by: [OTHER] },
        { _id: "n3", title: "C" },
      ]),
    };
    Notification.find.mockReturnValue(chain);
    Notification.countDocuments.mockResolvedValue(2);

    const r = res();
    await getAdminNotifications({ userId: ADMIN, query: {} }, r);

    const body = r.send.mock.calls[0][0];
    expect(body.unreadCount).toBe(2);
    expect(body.notifications.map((n) => n.read)).toEqual([true, false, false]);
    expect(body.notifications[0]).not.toHaveProperty("read_by");
    // unread count excludes what this admin already read
    expect(Notification.countDocuments.mock.calls[0][0].$and[1]).toEqual({
      read_by: { $ne: ADMIN },
    });
  });

  it("marks one notification read for that admin only and returns the new count", async () => {
    Notification.findOneAndUpdate.mockResolvedValue({ _id: "n1" });
    Notification.countDocuments.mockResolvedValue(4);

    const r = res();
    await markAdminNotificationRead(
      { userId: ADMIN, params: { id: "64b0000000000000000000aa" } },
      r,
    );

    expect(Notification.findOneAndUpdate.mock.calls[0][1]).toEqual({
      $addToSet: { read_by: ADMIN },
    });
    expect(r.send).toHaveBeenCalledWith({ success: true, unreadCount: 4 });
  });

  it("404s for an unknown, invalid, or not-visible notification", async () => {
    let r = res();
    await markAdminNotificationRead({ userId: ADMIN, params: { id: "nope" } }, r);
    expect(r.status).toHaveBeenCalledWith(404);

    Notification.findOneAndUpdate.mockResolvedValue(null);
    r = res();
    await markAdminNotificationRead(
      { userId: ADMIN, params: { id: "64b0000000000000000000aa" } },
      r,
    );
    expect(r.status).toHaveBeenCalledWith(404);
  });

  it("mark-all adds the admin to every unread notification", async () => {
    Notification.updateMany.mockResolvedValue({});
    const r = res();
    await markAllAdminNotificationsRead({ userId: ADMIN }, r);
    expect(Notification.updateMany.mock.calls[0][1]).toEqual({
      $addToSet: { read_by: ADMIN },
    });
    expect(r.send).toHaveBeenCalledWith({ success: true, unreadCount: 0 });
  });
});

describe("live events", () => {
  it("emits a single notification to the admin room on the admin event", () => {
    const emit = jest.fn();
    const io = { to: jest.fn(() => ({ emit })) };
    emitAdminNotification(io, { _id: "n1" });
    expect(io.to).toHaveBeenCalledWith("admin");
    expect(emit).toHaveBeenCalledWith("admin_notification", { _id: "n1" });
  });

  it("is a no-op without io or a notification", () => {
    expect(() => emitAdminNotification(undefined, { _id: "x" })).not.toThrow();
    expect(() => emitAdminNotification({ to: jest.fn() }, null)).not.toThrow();
  });
});

describe("authenticateAdminSocket", () => {
  const socketWith = (token) => ({
    handshake: { headers: token ? { cookie: `access_token=${token}` } : {} },
  });
  const sign = (payload) => jwt.sign(payload, process.env.JWT_SECRET);

  it("accepts an admin cookie", async () => {
    BlacklistedToken.findOne.mockResolvedValue(null);
    await expect(
      authenticateAdminSocket(socketWith(sign({ userId: ADMIN, role: 5000 }))),
    ).resolves.toBe(ADMIN);
  });

  it("rejects customers, missing, bad and blacklisted tokens", async () => {
    BlacklistedToken.findOne.mockResolvedValue(null);
    await expect(
      authenticateAdminSocket(socketWith(sign({ userId: ADMIN, role: 2001 }))),
    ).resolves.toBeNull();
    await expect(authenticateAdminSocket(socketWith(null))).resolves.toBeNull();
    await expect(authenticateAdminSocket(socketWith("garbage"))).resolves.toBeNull();

    BlacklistedToken.findOne.mockResolvedValue({ token: "x" });
    await expect(
      authenticateAdminSocket(socketWith(sign({ userId: ADMIN, role: 5000 }))),
    ).resolves.toBeNull();
  });
});
