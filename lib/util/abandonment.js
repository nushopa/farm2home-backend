const Cart = require("../../models/Cart");
const PendingOrder = require("../../models/PendingOrder");
const Order = require("../../models/Order");
const Notification = require("../../models/Notification");
const Customer = require("../../models/Customer");
const Product = require("../../models/Product");
const Device = require("../../models/Device");

const CHECKOUT_ABANDON_AFTER_MS = 10 * 60 * 1000;
const REMINDER_CATEGORIES = ["cart_reminder", "checkout_reminder"];

function toDate(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function idOf(value) {
  if (!value) return null;
  if (typeof value === "object" && value._id) return String(value._id);
  return String(value);
}

function latestByCustomer(docs, dateField = "createdAt") {
  const latest = new Map();
  for (const doc of docs || []) {
    const customerId = idOf(doc.customer_id);
    if (!customerId) continue;
    const date = toDate(doc[dateField]);
    const existing = latest.get(customerId);
    if (!existing || (date && date > existing.date)) {
      latest.set(customerId, { doc, date });
    }
  }
  return latest;
}

function buildCartGroups(carts, productNames) {
  const grouped = new Map();
  for (const row of carts || []) {
    const customerId = idOf(row.customer_id);
    if (!customerId) continue;
    const quantity = Math.max(Number(row.product_quatity) || 1, 1);
    const unitPrice = Number(row.unit_price) || 0;
    const productId = idOf(row.product_id);
    const updatedAt = toDate(row.updatedAt) || toDate(row.createdAt);
    const item = {
      productId: productId || null,
      name: productNames[productId] || row.product_name || "Item",
      quantity,
      unitPrice,
      lineTotal: unitPrice * quantity,
      priceOptionLabel: row.price_option_label || null,
    };

    let group = grouped.get(customerId);
    if (!group) {
      group = {
        items: [],
        itemCount: 0,
        totalQuantity: 0,
        estimatedValue: 0,
        lastActivityAt: null,
      };
      grouped.set(customerId, group);
    }
    group.items.push(item);
    group.itemCount += 1;
    group.totalQuantity += quantity;
    group.estimatedValue += item.lineTotal;
    if (updatedAt && (!group.lastActivityAt || updatedAt > group.lastActivityAt)) {
      group.lastActivityAt = updatedAt;
    }
  }
  return grouped;
}

function buildPendingGroups(pendings, { nowMs }) {
  const latest = latestByCustomer(pendings, "createdAt");
  const candidates = new Map();

  for (const [customerId, { doc, date }] of latest.entries()) {
    const status = doc.status;
    const createdAt = date || toDate(doc.updatedAt);
    if (!createdAt) continue;

    const isCandidate =
      status === "failed" ||
      (status === "pending" && nowMs - createdAt.getTime() >= CHECKOUT_ABANDON_AFTER_MS);
    if (!isCandidate) continue;

    const products = Array.isArray(doc.products) ? doc.products : [];
    const items = products.map((product) => {
      const quantity = Math.max(Number(product.product_quatity) || 1, 1);
      const unitPrice = Number(product.unit_price) || 0;
      return {
        productId: idOf(product.product_id),
        name: product.product_name || "Item",
        quantity,
        unitPrice,
        lineTotal: unitPrice * quantity,
        priceOptionLabel: product.price_option_label || null,
      };
    });

    const estimatedValue = Number.isFinite(Number(doc.amount))
      ? Number(doc.amount)
      : items.reduce((sum, item) => sum + item.lineTotal, 0);

    candidates.set(customerId, {
      pendingOrderId: String(doc._id || ""),
      status,
      items,
      itemCount: items.length,
      totalQuantity: items.reduce((sum, item) => sum + item.quantity, 0),
      estimatedValue,
      createdAt,
      lastActivityAt: toDate(doc.updatedAt) || createdAt,
    });
  }

  return candidates;
}

function buildReminderHistory(reminders) {
  const history = new Map();
  for (const reminder of reminders || []) {
    const customerId = idOf(reminder.customer_id ?? reminder._id);
    if (!customerId) continue;
    const createdAt = toDate(reminder.lastReminderAt) || toDate(reminder.createdAt);
    const category =
      reminder.lastCategory || reminder.category || reminder.metadata?.reminderStage || null;

    let entry = history.get(customerId);
    if (!entry) {
      entry = { remindersSent: 0, lastReminderAt: null, lastReminderStage: null };
      history.set(customerId, entry);
    }

    if (typeof reminder.remindersSent === "number") {
      entry.remindersSent = reminder.remindersSent;
    } else {
      entry.remindersSent += 1;
    }
    if (createdAt && (!entry.lastReminderAt || createdAt > entry.lastReminderAt)) {
      entry.lastReminderAt = createdAt;
      entry.lastReminderStage =
        category === "checkout_reminder" || category === "checkout"
          ? "checkout"
          : category === "cart_reminder" || category === "cart"
            ? "cart"
            : entry.lastReminderStage;
    }
  }
  return history;
}

function devicePushState(devicesForCustomer) {
  const withToken = (devicesForCustomer || []).filter(
    (device) => device.expoPushToken || device.webPushToken,
  );
  if (withToken.length === 0) {
    return { pushReachable: false, pushStatus: "no_device", platforms: [] };
  }

  const active = withToken.filter((device) => device.pushEnabled !== false);
  const platforms = Array.from(
    new Set(withToken.map((device) => device.platform).filter(Boolean)),
  );

  if (active.length === 0) {
    return { pushReachable: false, pushStatus: "push_disabled", platforms };
  }
  if (active.some((device) => device.marketingPushEnabled !== false)) {
    return { pushReachable: true, pushStatus: "reachable", platforms };
  }
  return { pushReachable: false, pushStatus: "promo_disabled", platforms };
}

/**
 * Pure assembly of abandonment entries from already-loaded collections.
 * Exported so the rules (converted-customer exclusion, stage selection,
 * reminder reachability) can be unit-tested without a database.
 */
function buildAbandonmentEntries({
  carts = [],
  pendings = [],
  orders = [],
  reminders = [],
  customers = [],
  devices = [],
  productNames = {},
  now = new Date(),
  since = null,
  stage = "all",
} = {}) {
  const nowDate = toDate(now) || new Date();
  const nowMs = nowDate.getTime();
  const sinceDate = since === null ? null : toDate(since);

  const cartGroups = buildCartGroups(carts, productNames);
  const pendingGroups = buildPendingGroups(pendings, { nowMs });
  const latestOrders = latestByCustomer(orders, "createdAt");
  const reminderHistory = buildReminderHistory(reminders);

  const customerMap = new Map();
  for (const customer of customers || []) {
    const customerId = idOf(customer);
    if (customerId) customerMap.set(customerId, customer);
  }

  const devicesByCustomer = new Map();
  for (const device of devices || []) {
    const customerId = idOf(device.userId);
    if (!customerId) continue;
    const list = devicesByCustomer.get(customerId) || [];
    list.push(device);
    devicesByCustomer.set(customerId, list);
  }

  const customerIds = new Set([...cartGroups.keys(), ...pendingGroups.keys()]);
  const entries = [];

  for (const customerId of customerIds) {
    const customer = customerMap.get(customerId);
    if (!customer) continue;

    const latestOrder = latestOrders.get(customerId)?.date || null;
    const cart = cartGroups.get(customerId);
    const pending = pendingGroups.get(customerId);

    const withinWindow = (date) => !sinceDate || (date && date >= sinceDate);

    const cartActive = Boolean(
      cart &&
        cart.itemCount > 0 &&
        withinWindow(cart.lastActivityAt) &&
        (!latestOrder || cart.lastActivityAt > latestOrder),
    );
    const checkoutActive = Boolean(
      pending &&
        withinWindow(pending.lastActivityAt) &&
        (!latestOrder || pending.lastActivityAt > latestOrder),
    );

    if (!cartActive && !checkoutActive) continue;

    const entryStage = checkoutActive ? "checkout" : "cart";
    const items = cartActive ? cart.items : pending.items;
    const value = checkoutActive ? pending.estimatedValue : cart.estimatedValue;
    const lastActivityAt = checkoutActive
      ? cartActive && cart.lastActivityAt > pending.lastActivityAt
        ? cart.lastActivityAt
        : pending.lastActivityAt
      : cart.lastActivityAt;

    const firstName = customer.first_name || "there";
    const lastName = customer.last_name || "";
    const name = `${customer.first_name || ""} ${customer.last_name || ""}`.trim() || "Customer";
    const pushState = devicePushState(devicesByCustomer.get(customerId));
    const history = reminderHistory.get(customerId);

    entries.push({
      customerId,
      firstName,
      lastName,
      name,
      email: customer.email || null,
      phone: customer.phone_number || null,
      stage: entryStage,
      items,
      itemCount: items.length,
      totalQuantity: items.reduce((sum, item) => sum + item.quantity, 0),
      value: Math.round(Number(value) || 0),
      estimatedValue: Math.round(Number(value) || 0),
      currency: "NGN",
      lastActivityAt: lastActivityAt ? lastActivityAt.toISOString() : null,
      cartItemCount: cartActive ? cart.itemCount : 0,
      cartValue: cartActive ? Math.round(cart.estimatedValue) : 0,
      pendingOrderId: checkoutActive ? pending.pendingOrderId : null,
      pendingStatus: checkoutActive ? pending.status : null,
      failureReason: checkoutActive
        ? pending.status === "failed"
          ? "payment_failed"
          : "checkout_not_completed"
        : null,
      pushReachable: pushState.pushReachable,
      pushStatus: pushState.pushStatus,
      platforms: pushState.platforms,
      remindersSent: history?.remindersSent || 0,
      lastReminderAt: history?.lastReminderAt ? history.lastReminderAt.toISOString() : null,
      lastReminderStage: history?.lastReminderStage || null,
    });
  }

  entries.sort((a, b) => {
    const aTime = a.lastActivityAt ? new Date(a.lastActivityAt).getTime() : 0;
    const bTime = b.lastActivityAt ? new Date(b.lastActivityAt).getTime() : 0;
    return bTime - aTime;
  });

  const filtered = stage === "all" ? entries : entries.filter((entry) => entry.stage === stage);

  const summary = {
    totalCustomers: filtered.length,
    cartOnly: filtered.filter((entry) => entry.stage === "cart").length,
    checkout: filtered.filter((entry) => entry.stage === "checkout").length,
    cartValue: filtered
      .filter((entry) => entry.stage === "cart")
      .reduce((sum, entry) => sum + entry.value, 0),
    checkoutValue: filtered
      .filter((entry) => entry.stage === "checkout")
      .reduce((sum, entry) => sum + entry.value, 0),
    totalValue: filtered.reduce((sum, entry) => sum + entry.value, 0),
    reachable: filtered.filter((entry) => entry.pushReachable).length,
    unreachable: filtered.filter((entry) => !entry.pushReachable).length,
    reminderEligible: filtered.filter((entry) => entry.pushReachable).length,
  };

  return { entries: filtered, summary };
}

async function loadAbandonmentReport({
  since,
  now = new Date(),
  stage = "all",
} = {}) {
  const sinceDate = toDate(since) || new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  const [cartRows, pendingOrders] = await Promise.all([
    Cart.find({ updatedAt: { $gte: sinceDate } })
      .sort({ updatedAt: -1 })
      .lean(),
    PendingOrder.aggregate([
      { $match: { createdAt: { $gte: sinceDate } } },
      { $sort: { createdAt: -1 } },
      { $group: { _id: "$customer_id", doc: { $first: "$$ROOT" } } },
      { $replaceRoot: { newRoot: "$doc" } },
    ]),
  ]);

  const customerIds = new Set();
  const productIds = new Set();

  for (const row of cartRows) {
    const customerId = idOf(row.customer_id);
    if (customerId) customerIds.add(customerId);
    const productId = idOf(row.product_id);
    if (productId) productIds.add(productId);
  }
  for (const pending of pendingOrders) {
    const customerId = idOf(pending.customer_id);
    if (customerId) customerIds.add(customerId);
    for (const product of pending.products || []) {
      const productId = idOf(product.product_id);
      if (productId) productIds.add(productId);
    }
  }

  if (customerIds.size === 0) {
    return { entries: [], summary: buildAbandonmentEntries({ since: sinceDate, now, stage }).summary };
  }

  const ids = Array.from(customerIds);
  const [orders, products, reminders, customers, devices] = await Promise.all([
    Order.find({ customer_id: { $in: ids }, createdAt: { $gte: sinceDate } })
      .select("customer_id createdAt")
      .lean(),
    Product.find({ _id: { $in: Array.from(productIds) } })
      .select("product_name")
      .lean(),
    Notification.aggregate([
      {
        $match: {
          customer_id: { $in: ids },
          category: { $in: REMINDER_CATEGORIES },
        },
      },
      { $sort: { createdAt: 1 } },
      {
        $group: {
          _id: "$customer_id",
          remindersSent: { $sum: 1 },
          lastReminderAt: { $last: "$createdAt" },
          lastCategory: { $last: "$category" },
        },
      },
    ]),
    Customer.find({ _id: { $in: ids } })
      .select("first_name last_name email phone_number")
      .lean(),
    Device.find({ userModel: "Customer", userId: { $in: ids } })
      .select(
        "userId platform expoPushToken webPushToken pushEnabled marketingPushEnabled",
      )
      .lean(),
  ]);

  const productNames = {};
  for (const product of products) {
    productNames[idOf(product)] = product.product_name;
  }

  return buildAbandonmentEntries({
    carts: cartRows,
    pendings: pendingOrders,
    orders,
    reminders,
    customers,
    devices,
    productNames,
    now,
    since: sinceDate,
    stage,
  });
}

module.exports = {
  CHECKOUT_ABANDON_AFTER_MS,
  REMINDER_CATEGORIES,
  buildAbandonmentEntries,
  loadAbandonmentReport,
};
