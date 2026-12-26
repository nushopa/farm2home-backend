jest.mock("../lib/firebaseAdmin", () => ({
  getCredential: jest.fn(),
  admin: { messaging: () => ({ send: jest.fn() }) },
}));
const mockSendPushNotification = jest.fn();
jest.mock("../lib/util/sendPush", () => ({
  sendPushNotification: mockSendPushNotification,
}));
jest.mock("../lib/util/deliverNotification", () => ({
  sendNotificationEmail: jest.fn(),
  emailAllUsers: jest.fn(),
}));
jest.mock("../models/AnalyticsEvent", () => ({
  create: jest.fn().mockResolvedValue({}),
  insertMany: jest.fn().mockResolvedValue({}),
  aggregate: jest.fn(),
  distinct: jest.fn(),
}));
jest.mock("../models/Order", () => ({
  aggregate: jest.fn(),
  find: jest.fn(),
}));
jest.mock("../models/Notification", () => ({
  create: jest.fn(),
  find: jest.fn(),
  updateMany: jest.fn(),
}));
jest.mock("../lib/util/optionalAuth", () => ({ getOptionalUser: jest.fn() }));
const mockLoadAbandonmentReport = jest.fn();
jest.mock("../lib/util/abandonment", () => ({
  loadAbandonmentReport: mockLoadAbandonmentReport,
  REMINDER_CATEGORIES: ["cart_reminder", "checkout_reminder"],
}));

const AnalyticsEvent = require("../models/AnalyticsEvent");
const Order = require("../models/Order");
const Notification = require("../models/Notification");
const { getOptionalUser } = require("../lib/util/optionalAuth");
const {
  buildAnalyticsEvent,
  recordOrderPlacedAnalytics,
} = require("../lib/util/analytics");
const {
  trackEvents,
  getAnalyticsOverview,
  getAbandonmentList,
  sendAbandonmentReminders,
  defaultReminderCopy,
} = require("../controllers/analytics.controller");

const createRes = () => {
  const res = {
    status: jest.fn(),
    json: jest.fn(),
    send: jest.fn(),
  };
  res.status.mockReturnValue(res);
  return res;
};

const CUSTOMER_ID = "64a000000000000000000003";
const OTHER_ID = "64a000000000000000000004";

beforeEach(() => {
  jest.clearAllMocks();
  getOptionalUser.mockResolvedValue(null);
});

describe("analytics event normalization", () => {
  it("accepts client events, sanitizes metadata, and ignores client-supplied customer ids", () => {
    const now = new Date("2026-12-26T12:00:00.000Z");
    const doc = buildAnalyticsEvent(
      {
        type: "app_open",
        visitorId: " device-1 ",
        sessionId: "session-1",
        customerId: "64a000000000000000000099",
        platform: "ios",
        appVersion: "1.0.0",
        route: "/",
        occurredAt: "2026-12-26T11:58:00.000Z",
        metadata: {
          source: "icon",
          "bad key": "x",
          nested: { ignored: true },
          long: "x".repeat(250),
        },
      },
      { now },
    );

    expect(doc).toMatchObject({
      type: "app_open",
      visitorId: "device-1",
      sessionId: "session-1",
      customerId: null,
      platform: "ios",
      appVersion: "1.0.0",
      route: "/",
    });
    expect(doc.occurredAt.toISOString()).toBe("2026-12-26T11:58:00.000Z");
    expect(doc.metadata.source).toBe("icon");
    expect(doc.metadata["bad key"]).toBeUndefined();
    expect(doc.metadata.nested).toBeUndefined();
    expect(doc.metadata.long).toHaveLength(200);
  });

  it("attributes events to the authenticated customer, falling back to customer visitor id", () => {
    const doc = buildAnalyticsEvent(
      { type: "checkout_started", sessionId: "s1" },
      { customerId: CUSTOMER_ID, now: new Date("2026-12-26T12:00:00.000Z") },
    );
    expect(String(doc.customerId)).toBe(CUSTOMER_ID);
    expect(doc.visitorId).toBe(`customer:${CUSTOMER_ID}`);
  });

  it("rejects server-only and unknown event types from clients but allows order_placed server-side", () => {
    expect(buildAnalyticsEvent({ type: "order_placed", visitorId: "d1" })).toBeNull();
    expect(buildAnalyticsEvent({ type: "bogus", visitorId: "d1" })).toBeNull();

    const orderEvent = buildAnalyticsEvent(
      { type: "order_placed", visitorId: "server", occurredAt: "2026-12-26T12:00:00.000Z" },
      { allowServerTypes: true, now: new Date("2026-12-26T12:00:00.000Z") },
    );
    expect(orderEvent.type).toBe("order_placed");
  });

  it("records order_placed events with order metadata", async () => {
    AnalyticsEvent.create.mockClear();
    await recordOrderPlacedAnalytics({
      orderID: "ref-1",
      customer_id: CUSTOMER_ID,
      amount_paid: 4500,
      order_type: "local",
      products: [{}, {}],
      createdAt: new Date("2026-12-26T12:00:00.000Z"),
    });
    expect(AnalyticsEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "order_placed",
        metadata: expect.objectContaining({
          orderId: "ref-1",
          amount: 4500,
          itemCount: 2,
        }),
      }),
    );
  });
});

describe("POST /analytics/events", () => {
  it("stores valid events and attributes them to the signed-in customer", async () => {
    getOptionalUser.mockResolvedValue({ userId: CUSTOMER_ID, userModel: "Customer" });
    const res = createRes();

    await trackEvents(
      {
        body: {
          events: [
            { type: "app_open", visitorId: "d1", customerId: "forged-id" },
            { type: "order_placed", visitorId: "d1" },
          ],
        },
      },
      res,
    );

    expect(AnalyticsEvent.insertMany).toHaveBeenCalledTimes(1);
    const docs = AnalyticsEvent.insertMany.mock.calls[0][0];
    expect(docs).toHaveLength(1);
    expect(String(docs[0].customerId)).toBe(CUSTOMER_ID);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({ success: true, accepted: 1, rejected: 1 });
  });

  it("rejects missing, empty, and oversized batches", async () => {
    let res = createRes();
    await trackEvents({ body: {} }, res);
    expect(res.status).toHaveBeenCalledWith(400);

    res = createRes();
    await trackEvents({ body: { events: [] } }, res);
    expect(res.status).toHaveBeenCalledWith(400);

    res = createRes();
    await trackEvents(
      {
        body: {
          events: Array.from({ length: 26 }, () => ({
            type: "app_open",
            visitorId: "d1",
          })),
        },
      },
      res,
    );
    expect(res.status).toHaveBeenCalledWith(400);
  });
});

describe("GET /analytics/overview", () => {
  it("combines visit, order, and abandonment metrics into a zero-filled daily series", async () => {
    const now = new Date();
    const today = now.toISOString().slice(0, 10);
    const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);

    AnalyticsEvent.aggregate
      .mockResolvedValueOnce([
        {
          _id: today,
          visits: 3,
          visitors: ["v1", "v2", "v1"],
          registered: [null, "v2", null],
        },
        {
          _id: yesterday,
          visits: 1,
          visitors: ["v1"],
          registered: ["v1"],
        },
      ])
      .mockResolvedValueOnce([{ _id: "/", views: 5 }]);
    Order.aggregate
      .mockResolvedValueOnce([
        { _id: today, orders: 2, revenue: 9000 },
        { _id: yesterday, orders: 1, revenue: 3000 },
      ])
      .mockResolvedValueOnce([
        { _id: "local", orders: 2, revenue: 9000 },
        { _id: "export", orders: 1, revenue: 3000 },
      ]);
    AnalyticsEvent.distinct.mockResolvedValue([CUSTOMER_ID]);
    mockLoadAbandonmentReport.mockResolvedValue({
      entries: [],
      summary: {
        totalCustomers: 4,
        cartOnly: 2,
        checkout: 2,
        totalValue: 15000,
        reachable: 3,
      },
    });

    const res = createRes();
    await getAnalyticsOverview({ query: { days: "2" } }, res);

    const body = res.json.mock.calls[0][0];
    expect(body.success).toBe(true);
    expect(body.range.days).toBe(2);
    expect(body.daily).toHaveLength(2);
    expect(body.visits).toMatchObject({
      totalVisits: 4,
      uniqueVisitors: 2,
      registeredVisitors: 2,
      anonymousVisitors: 0,
      knownCustomers: 1,
    });
    expect(body.orders).toMatchObject({
      totalOrders: 3,
      totalRevenue: 12000,
      ordersToday: 2,
      averageOrderValue: 4000,
    });
    expect(body.orders.byType[0]).toEqual({ orderType: "local", orders: 2, revenue: 9000 });
    expect(body.abandonment.totalCustomers).toBe(4);
    expect(body.topScreens).toEqual([{ route: "/", views: 5 }]);
  });
});

describe("GET /analytics/abandonment", () => {
  it("filters by stage and search and slices to the limit", async () => {
    mockLoadAbandonmentReport.mockResolvedValue({
      entries: [
        {
          customerId: CUSTOMER_ID,
          name: "Ada Lovelace",
          email: "ada@example.com",
          stage: "cart",
          itemCount: 2,
        },
        {
          customerId: OTHER_ID,
          name: "John Doe",
          email: "john@example.com",
          stage: "checkout",
          itemCount: 1,
        },
      ],
      summary: { totalCustomers: 2 },
    });

    let res = createRes();
    await getAbandonmentList(
      { query: { days: "30", stage: "all", q: "ada", limit: "1" } },
      res,
    );
    expect(mockLoadAbandonmentReport).toHaveBeenCalledWith(
      expect.objectContaining({ stage: "all" }),
    );
    let body = res.json.mock.calls[0][0];
    expect(body.total).toBe(1);
    expect(body.entries).toHaveLength(1);
    expect(body.entries[0].customerId).toBe(CUSTOMER_ID);

    res = createRes();
    await getAbandonmentList({ query: { stage: "cart" } }, res);
    expect(mockLoadAbandonmentReport).toHaveBeenLastCalledWith(
      expect.objectContaining({ stage: "cart" }),
    );
    body = res.json.mock.calls[0][0];
    expect(body.stage).toBe("cart");
  });
});

describe("POST /analytics/reminders", () => {
  const entry = (overrides = {}) => ({
    customerId: CUSTOMER_ID,
    firstName: "Ada",
    name: "Ada Lovelace",
    email: "ada@example.com",
    stage: "cart",
    items: [{ name: "Apples", quantity: 2 }],
    itemCount: 2,
    cartItemCount: 2,
    cartValue: 4000,
    value: 4000,
    pendingOrderId: null,
    pushReachable: true,
    pushStatus: "reachable",
    ...overrides,
  });

  it("builds stage-specific default copy", () => {
    expect(defaultReminderCopy(entry()).body).toContain("Ada, 2 items");
    expect(defaultReminderCopy(entry({ stage: "checkout" })).title).toBe(
      "Finish your order",
    );
    expect(defaultReminderCopy(entry({ firstName: null })).body.startsWith("2 items")).toBe(
      true,
    );
  });

  it("sends personalized in-app and push reminders for each abandoned stage", async () => {
    mockLoadAbandonmentReport.mockResolvedValue({
      entries: [entry()],
      summary: {},
    });
    Notification.create.mockResolvedValue({ _id: "n1" });
    mockSendPushNotification.mockResolvedValue([{ status: "ok" }, { status: "error" }]);
    const emit = jest.fn();
    const io = { to: jest.fn(() => ({ emit })) };

    const res = createRes();
    await sendAbandonmentReminders(io)(
      { body: { customerIds: [CUSTOMER_ID] } },
      res,
      jest.fn(),
    );

    expect(Notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        customer_id: CUSTOMER_ID,
        recipient_id: CUSTOMER_ID,
        recipient_role: 2001,
        category: "cart_reminder",
        metadata: expect.objectContaining({
          route: "/cart",
          reminderStage: "cart",
          audience: "abandonment",
        }),
      }),
    );
    expect(io.to).toHaveBeenCalledWith(`customer_${CUSTOMER_ID}`);
    expect(emit).toHaveBeenCalledWith("notification", { _id: "n1" });
    expect(mockSendPushNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: CUSTOMER_ID,
        kind: "marketing",
        data: expect.objectContaining({
          type: "cart_reminder",
          route: "/cart",
          notificationId: "n1",
        }),
      }),
    );

    const body = res.json.mock.calls[0][0];
    expect(body).toMatchObject({ success: true, notified: 1, pushDelivered: 1, skipped: 0 });
    expect(body.results[0]).toMatchObject({ status: "sent", pushSent: true, pushTickets: 1 });
  });

  it("routes checkout reminders to the Checkout screen and skips converted customers", async () => {
    mockLoadAbandonmentReport.mockResolvedValue({
      entries: [
        entry({
          stage: "checkout",
          pendingOrderId: "pending-1",
          itemCount: 1,
          items: [{ name: "Rice", quantity: 1 }],
        }),
      ],
      summary: {},
    });
    Notification.create.mockResolvedValue({ _id: "n2" });
    mockSendPushNotification.mockResolvedValue([{ status: "ok" }]);

    const res = createRes();
    await sendAbandonmentReminders(null)(
      { body: { customerIds: [CUSTOMER_ID, OTHER_ID] } },
      res,
      jest.fn(),
    );

    expect(Notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        category: "checkout_reminder",
        metadata: expect.objectContaining({
          route: "/Checkout",
          pendingOrderId: "pending-1",
        }),
      }),
    );
    const body = res.json.mock.calls[0][0];
    expect(body).toMatchObject({ notified: 1, skipped: 1, failed: 0 });
    expect(body.results.find((r) => r.customerId === OTHER_ID)).toMatchObject({
      status: "skipped",
      reason: "not_abandoned",
    });
  });

  it("uses custom title and message when provided", async () => {
    mockLoadAbandonmentReport.mockResolvedValue({ entries: [entry()], summary: {} });
    Notification.create.mockResolvedValue({ _id: "n3" });
    mockSendPushNotification.mockResolvedValue([]);

    const res = createRes();
    await sendAbandonmentReminders(null)(
      {
        body: {
          customerIds: [CUSTOMER_ID],
          title: "Come back!",
          body: "Your basket misses you.",
        },
      },
      res,
      jest.fn(),
    );

    expect(Notification.create).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Come back!", message: "Your basket misses you." }),
    );
    expect(res.json.mock.calls[0][0].pushDelivered).toBe(0);
  });

  it("validates recipients and message length", async () => {
    let res = createRes();
    await sendAbandonmentReminders(null)({ body: { customerIds: [] } }, res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(400);

    res = createRes();
    await sendAbandonmentReminders(null)({ body: { customerIds: ["nope"] } }, res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(400);

    res = createRes();
    await sendAbandonmentReminders(null)(
      {
        body: {
          customerIds: [CUSTOMER_ID],
          title: "x".repeat(121),
        },
      },
      res,
      jest.fn(),
    );
    expect(res.status).toHaveBeenCalledWith(400);
    expect(mockLoadAbandonmentReport).not.toHaveBeenCalled();
  });
});
