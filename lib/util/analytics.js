const mongoose = require("mongoose");
const AnalyticsEvent = require("../../models/AnalyticsEvent");

const CLIENT_EVENT_TYPES = new Set([
  "app_open",
  "screen_view",
  "checkout_started",
  "checkout_abandoned",
]);

const SERVER_EVENT_TYPES = new Set(["order_placed"]);

const ALLOWED_PLATFORMS = new Set(["ios", "android", "web"]);

const MAX_EVENT_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
const MAX_METADATA_KEYS = 20;

function cleanString(value, maxLength) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLength);
}

function sanitizeMetadata(metadata) {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return {};
  }

  const clean = {};
  for (const [key, value] of Object.entries(metadata).slice(0, MAX_METADATA_KEYS)) {
    if (!/^[a-zA-Z0-9_.-]{1,64}$/.test(key)) continue;

    if (value === null || typeof value === "boolean") {
      clean[key] = value;
    } else if (typeof value === "number" && Number.isFinite(value)) {
      clean[key] = value;
    } else if (typeof value === "string") {
      clean[key] = value.slice(0, 200);
    } else if (Array.isArray(value)) {
      clean[key] = value
        .slice(0, 10)
        .map((item) => {
          if (typeof item === "string") return item.slice(0, 100);
          if (typeof item === "number" && Number.isFinite(item)) return item;
          if (typeof item === "boolean") return item;
          return null;
        })
        .filter((item) => item !== null);
    }
  }
  return clean;
}

/**
 * Normalizes one analytics event. Returns null when the event should be
 * dropped (unknown type or no way to attribute the visit).
 */
function buildAnalyticsEvent(
  raw,
  { customerId = null, now = new Date(), allowServerTypes = false } = {},
) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;

  const type = cleanString(raw.type, 64);
  const allowedTypes = allowServerTypes
    ? new Set([...CLIENT_EVENT_TYPES, ...SERVER_EVENT_TYPES])
    : CLIENT_EVENT_TYPES;
  if (!type || !allowedTypes.has(type)) return null;

  const safeCustomerId =
    customerId && mongoose.isValidObjectId(customerId)
      ? mongoose.Types.ObjectId.createFromHexString(String(customerId))
      : null;

  let visitorId = cleanString(raw.visitorId ?? raw.deviceId, 120);
  if (!visitorId && safeCustomerId) {
    visitorId = `customer:${String(safeCustomerId)}`;
  }
  if (!visitorId) return null;

  const sessionId = cleanString(raw.sessionId, 120);
  const platform = ALLOWED_PLATFORMS.has(raw.platform) ? raw.platform : "unknown";
  const appVersion = cleanString(raw.appVersion, 40);
  const route = cleanString(raw.route, 200);

  let occurredAt = raw.occurredAt ? new Date(raw.occurredAt) : now;
  if (Number.isNaN(occurredAt.getTime())) occurredAt = now;

  const earliest = new Date(now.getTime() - MAX_EVENT_AGE_MS);
  const latest = new Date(now.getTime() + MAX_FUTURE_SKEW_MS);
  if (occurredAt < earliest) occurredAt = earliest;
  if (occurredAt > latest) occurredAt = now;

  return {
    type,
    visitorId,
    sessionId,
    customerId: safeCustomerId,
    platform,
    appVersion,
    route,
    metadata: sanitizeMetadata(raw.metadata),
    occurredAt,
  };
}

async function recordAnalyticsEvent(raw, options = {}) {
  try {
    const doc = buildAnalyticsEvent(raw, {
      now: options.now || new Date(),
      customerId: options.customerId ?? raw?.customerId ?? null,
      allowServerTypes: Boolean(options.allowServerTypes),
    });
    if (!doc) return null;
    return await AnalyticsEvent.create(doc);
  } catch (error) {
    console.error("recordAnalyticsEvent failed:", error?.message || error);
    return null;
  }
}

async function recordOrderPlacedAnalytics(order) {
  if (!order) return null;
  const occurredAt =
    order.createdAt instanceof Date
      ? order.createdAt
      : order.createdAt
        ? new Date(order.createdAt)
        : new Date();

  return recordAnalyticsEvent(
    {
      type: "order_placed",
      customerId: order.customer_id,
      route: "/order-status",
      metadata: {
        orderId: order.orderID,
        amount: Number(order.amount_paid) || 0,
        orderType: order.order_type || "local",
        itemCount: Array.isArray(order.products) ? order.products.length : 0,
      },
      occurredAt,
    },
    {
      allowServerTypes: true,
      customerId: order.customer_id,
      now: occurredAt,
    },
  );
}

module.exports = {
  CLIENT_EVENT_TYPES,
  SERVER_EVENT_TYPES,
  buildAnalyticsEvent,
  sanitizeMetadata,
  recordAnalyticsEvent,
  recordOrderPlacedAnalytics,
};
