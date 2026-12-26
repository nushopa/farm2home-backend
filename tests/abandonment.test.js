const { buildAbandonmentEntries } = require("../lib/util/abandonment");

const NOW = new Date("2026-12-26T12:00:00.000Z");
const SINCE = new Date("2026-12-01T00:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const MINUTE = 60 * 1000;

const CUSTOMER_A = "64a000000000000000000001";
const CUSTOMER_B = "64a000000000000000000002";
const CUSTOMER_C = "64a000000000000000000003";
const CUSTOMER_D = "64a000000000000000000004";

const customer = (id, firstName = "Ada") => ({
  _id: id,
  first_name: firstName,
  last_name: "Customer",
  email: `${firstName.toLowerCase()}@example.com`,
  phone_number: "08012345678",
});

const cartRow = (customerId, overrides = {}) => ({
  customer_id: customerId,
  product_id: "prod-1",
  product_quatity: 2,
  unit_price: 1500,
  price_option_label: "2kg",
  createdAt: new Date(NOW.getTime() - 3 * HOUR),
  updatedAt: new Date(NOW.getTime() - 2 * HOUR),
  ...overrides,
});

const pending = (customerId, overrides = {}) => ({
  _id: `pending-${customerId}`,
  customer_id: customerId,
  status: "pending",
  amount: 4500,
  products: [
    {
      product_id: "prod-2",
      product_name: "Rice",
      product_quatity: 1,
      unit_price: 4000,
    },
  ],
  createdAt: new Date(NOW.getTime() - 20 * MINUTE),
  updatedAt: new Date(NOW.getTime() - 20 * MINUTE),
  ...overrides,
});

describe("buildAbandonmentEntries", () => {
  it("classifies cart-only customers with items, value, and reminder reachability", () => {
    const { entries, summary } = buildAbandonmentEntries({
      carts: [cartRow(CUSTOMER_A)],
      customers: [customer(CUSTOMER_A)],
      devices: [
        {
          userId: CUSTOMER_A,
          platform: "ios",
          expoPushToken: "ExponentPushToken[x]",
          pushEnabled: true,
          marketingPushEnabled: true,
        },
      ],
      productNames: { "prod-1": "Tomatoes" },
      now: NOW,
      since: SINCE,
    });

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      customerId: CUSTOMER_A,
      stage: "cart",
      itemCount: 1,
      totalQuantity: 2,
      value: 3000,
      pushReachable: true,
      pushStatus: "reachable",
    });
    expect(entries[0].items[0]).toMatchObject({
      name: "Tomatoes",
      quantity: 2,
      unitPrice: 1500,
    });
    expect(summary).toMatchObject({
      totalCustomers: 1,
      cartOnly: 1,
      checkout: 0,
      cartValue: 3000,
      totalValue: 3000,
      reachable: 1,
    });
  });

  it("prefers unfinished checkout stage when a failed pending order is newer than the cart", () => {
    const { entries, summary } = buildAbandonmentEntries({
      carts: [cartRow(CUSTOMER_A)],
      pendings: [
        pending(CUSTOMER_A, {
          status: "failed",
          createdAt: new Date(NOW.getTime() - 15 * MINUTE),
          updatedAt: new Date(NOW.getTime() - 14 * MINUTE),
        }),
      ],
      customers: [customer(CUSTOMER_A)],
      now: NOW,
      since: SINCE,
    });

    expect(entries[0]).toMatchObject({
      stage: "checkout",
      value: 4500,
      pendingOrderId: `pending-${CUSTOMER_A}`,
      pendingStatus: "failed",
      failureReason: "payment_failed",
      cartItemCount: 1,
      cartValue: 3000,
    });
    expect(summary).toMatchObject({
      cartOnly: 0,
      checkout: 1,
      checkoutValue: 4500,
    });
  });

  it("ignores fresh pending payments but counts timed-out pending checkouts", () => {
    const fresh = buildAbandonmentEntries({
      carts: [cartRow(CUSTOMER_A)],
      pendings: [
        pending(CUSTOMER_A, {
          createdAt: new Date(NOW.getTime() - 5 * MINUTE),
          updatedAt: new Date(NOW.getTime() - 5 * MINUTE),
        }),
      ],
      customers: [customer(CUSTOMER_A)],
      now: NOW,
      since: SINCE,
    });
    expect(fresh.entries).toHaveLength(1);
    expect(fresh.entries[0].stage).toBe("cart");

    const timedOut = buildAbandonmentEntries({
      carts: [cartRow(CUSTOMER_A)],
      pendings: [pending(CUSTOMER_A)],
      customers: [customer(CUSTOMER_A)],
      now: NOW,
      since: SINCE,
    });
    expect(timedOut.entries[0]).toMatchObject({
      stage: "checkout",
      pendingStatus: "pending",
      failureReason: "checkout_not_completed",
    });
  });

  it("excludes customers who ordered after abandoning", () => {
    const { entries } = buildAbandonmentEntries({
      carts: [cartRow(CUSTOMER_A)],
      pendings: [
        pending(CUSTOMER_A, {
          status: "failed",
          createdAt: new Date(NOW.getTime() - 3 * HOUR),
        }),
      ],
      orders: [
        {
          customer_id: CUSTOMER_A,
          createdAt: new Date(NOW.getTime() - 10 * MINUTE),
        },
      ],
      customers: [customer(CUSTOMER_A)],
      now: NOW,
      since: SINCE,
    });
    expect(entries).toHaveLength(0);
  });

  it("keeps new carts created after the last order", () => {
    const { entries } = buildAbandonmentEntries({
      carts: [cartRow(CUSTOMER_A)],
      orders: [
        {
          customer_id: CUSTOMER_A,
          createdAt: new Date(NOW.getTime() - 3 * HOUR),
        },
      ],
      customers: [customer(CUSTOMER_A)],
      now: NOW,
      since: SINCE,
    });
    expect(entries).toHaveLength(1);
  });

  it("drops stale activity outside the requested window", () => {
    const { entries } = buildAbandonmentEntries({
      carts: [
        cartRow(CUSTOMER_A, {
          createdAt: new Date(NOW.getTime() - 40 * 24 * HOUR),
          updatedAt: new Date(NOW.getTime() - 40 * 24 * HOUR),
        }),
      ],
      customers: [customer(CUSTOMER_A)],
      now: NOW,
      since: SINCE,
    });
    expect(entries).toHaveLength(0);
  });

  it("reports device reachability states and groups reminder history", () => {
    const { entries } = buildAbandonmentEntries({
      carts: [
        cartRow(CUSTOMER_A),
        cartRow(CUSTOMER_B),
        cartRow(CUSTOMER_C),
        cartRow(CUSTOMER_D),
      ],
      customers: [
        customer(CUSTOMER_A, "Ada"),
        customer(CUSTOMER_B, "Bob"),
        customer(CUSTOMER_C, "Cara"),
        customer(CUSTOMER_D, "Dan"),
      ],
      devices: [
        {
          userId: CUSTOMER_A,
          platform: "ios",
          expoPushToken: "ExponentPushToken[a]",
          pushEnabled: true,
          marketingPushEnabled: false,
        },
        {
          userId: CUSTOMER_B,
          platform: "android",
          expoPushToken: "ExponentPushToken[b]",
          pushEnabled: false,
          marketingPushEnabled: true,
        },
        {
          userId: CUSTOMER_C,
          platform: "android",
          webPushToken: "web-token",
          pushEnabled: true,
          marketingPushEnabled: true,
        },
      ],
      reminders: [
        {
          _id: CUSTOMER_A,
          remindersSent: 2,
          lastReminderAt: new Date(NOW.getTime() - 1 * HOUR),
          lastCategory: "cart_reminder",
        },
      ],
      now: NOW,
      since: SINCE,
    });

    const byId = Object.fromEntries(entries.map((entry) => [entry.customerId, entry]));
    expect(byId[CUSTOMER_A]).toMatchObject({
      pushReachable: false,
      pushStatus: "promo_disabled",
      remindersSent: 2,
      lastReminderStage: "cart",
    });
    expect(byId[CUSTOMER_A].lastReminderAt).toBe(
      new Date(NOW.getTime() - 1 * HOUR).toISOString(),
    );
    expect(byId[CUSTOMER_B]).toMatchObject({
      pushReachable: false,
      pushStatus: "push_disabled",
    });
    expect(byId[CUSTOMER_C]).toMatchObject({
      pushReachable: true,
      pushStatus: "reachable",
    });
    expect(byId[CUSTOMER_D]).toMatchObject({
      pushReachable: false,
      pushStatus: "no_device",
    });
  });

  it("filters by stage and summarizes only the requested stage", () => {
    const { entries, summary } = buildAbandonmentEntries({
      carts: [cartRow(CUSTOMER_A), cartRow(CUSTOMER_B)],
      pendings: [
        pending(CUSTOMER_B, {
          status: "failed",
          createdAt: new Date(NOW.getTime() - 30 * MINUTE),
          updatedAt: new Date(NOW.getTime() - 20 * MINUTE),
        }),
      ],
      customers: [customer(CUSTOMER_A), customer(CUSTOMER_B)],
      now: NOW,
      since: SINCE,
      stage: "checkout",
    });

    expect(entries).toHaveLength(1);
    expect(entries[0].customerId).toBe(CUSTOMER_B);
    expect(summary).toMatchObject({
      totalCustomers: 1,
      cartOnly: 0,
      checkout: 1,
      cartValue: 0,
      checkoutValue: 4500,
    });
  });
});
