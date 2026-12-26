const mongoose = require("mongoose");
const { sanitizeMetadata } = require("./analytics");

const ERROR_SOURCES = [
  { value: "nushopa-mobile", label: "Nushopa Mobile", platform: "mobile" },
  { value: "merchant", label: "Merchant", platform: "mobile" },
  { value: "nushopa", label: "Nushopa Web", platform: "web" },
  { value: "nushopa-admin", label: "Admin", platform: "web" },
  { value: "nushopa-market-rep", label: "Market Rep", platform: "web" },
  { value: "nushopa-logistics", label: "Logistics", platform: "web" },
];

const SOURCE_VALUES = new Set(ERROR_SOURCES.map((source) => source.value));
const WEB_SOURCES = new Set(
  ERROR_SOURCES.filter((source) => source.platform === "web").map((source) => source.value),
);
const LEVEL_VALUES = new Set(["error", "warning", "fatal"]);
const PLATFORM_VALUES = new Set(["ios", "android", "web", "unknown"]);
const MAX_ERROR_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;

function cleanString(value, maxLength) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLength);
}

/**
 * Normalizes one client error report. Returns null when the report cannot be
 * attributed to one of the known apps/websites or has no message.
 */
function buildErrorLog(raw, { user = null, now = new Date(), userAgent = "" } = {}) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;

  const source = cleanString(raw.source, 64);
  if (!source || !SOURCE_VALUES.has(source)) return null;

  const message =
    cleanString(raw.message, 2000) ||
    cleanString(raw.error?.message, 2000) ||
    (typeof raw.error === "string" ? cleanString(raw.error, 2000) : null);
  if (!message) return null;

  const stack = cleanString(raw.stack, 8000) || cleanString(raw.error?.stack, 8000);
  const rawLevel = cleanString(raw.level, 32);
  const level = raw.fatal
    ? "fatal"
    : LEVEL_VALUES.has(rawLevel)
      ? rawLevel
      : "error";

  const rawPlatform = cleanString(raw.platform, 32);
  const platform = PLATFORM_VALUES.has(rawPlatform)
    ? rawPlatform
    : WEB_SOURCES.has(source)
      ? "web"
      : "unknown";

  let occurredAt = raw.occurredAt ? new Date(raw.occurredAt) : now;
  if (Number.isNaN(occurredAt.getTime())) occurredAt = now;
  const earliest = new Date(now.getTime() - MAX_ERROR_AGE_MS);
  const latest = new Date(now.getTime() + MAX_FUTURE_SKEW_MS);
  if (occurredAt < earliest) occurredAt = earliest;
  if (occurredAt > latest) occurredAt = now;

  const userId =
    user?.userId && mongoose.isValidObjectId(user.userId)
      ? mongoose.Types.ObjectId.createFromHexString(String(user.userId))
      : null;

  return {
    source,
    platform,
    level,
    message,
    stack,
    route: cleanString(raw.route, 300),
    appVersion: cleanString(raw.appVersion, 40),
    deviceId: cleanString(raw.deviceId ?? raw.visitorId, 120),
    userAgent: cleanString(raw.userAgent ?? userAgent, 500),
    user_id: userId,
    user_model: userId ? cleanString(user.userModel, 64) : null,
    metadata: sanitizeMetadata(raw.metadata),
    occurredAt,
  };
}

module.exports = {
  ERROR_SOURCES,
  SOURCE_VALUES,
  LEVEL_VALUES,
  buildErrorLog,
  cleanString,
};
