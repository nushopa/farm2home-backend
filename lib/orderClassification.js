const {
  BULK_ORDER_MIN_QUANTITY,
  BULK_ORDER_MIN_SUBTOTAL,
  DEFAULT_ORDER_COUNTRY,
} = require("../constant/orderRules");

const ORDER_TYPES = ["local", "bulk", "export"];

const COUNTRY_ALIASES = {
  NIGERIA: "NG",
  "UNITED KINGDOM": "GB",
  UK: "GB",
  "UNITED STATES": "US",
  USA: "US",
  "UNITED STATES OF AMERICA": "US",
  CANADA: "CA",
  GHANA: "GH",
};

/** Two-letter ISO country code, or "" when the value is missing/unknown. */
function normalizeCountry(value) {
  if (typeof value !== "string") return "";
  const raw = value.trim().toUpperCase();
  if (!raw) return "";
  if (COUNTRY_ALIASES[raw]) return COUNTRY_ALIASES[raw];
  return /^[A-Z]{2}$/.test(raw) ? raw : "";
}

function addressCountry(address) {
  if (!address || typeof address !== "object") return DEFAULT_ORDER_COUNTRY;
  return (
    normalizeCountry(address.country) ||
    normalizeCountry(address.country_code) ||
    normalizeCountry(address.countryCode) ||
    DEFAULT_ORDER_COUNTRY
  );
}

function lineQuantity(line) {
  const qty = Number(line?.product_quatity ?? line?.quantity ?? 0);
  return Number.isFinite(qty) && qty > 0 ? qty : 0;
}

function linesSubtotal(lines = []) {
  return lines.reduce(
    (sum, line) =>
      sum + (Number(line?.unit_price) || 0) * lineQuantity(line),
    0,
  );
}

/**
 * Decide how an order should be treated:
 *  - export: delivery address is outside Nigeria (takes priority)
 *  - bulk:   explicit is_bulk flag, or quantity/subtotal over the bulk rules
 *  - local:  everything else
 * `is_bulk` stays true for a large export order too, so both facts are kept.
 */
function classifyOrder({ lines = [], subtotal, address, is_bulk } = {}) {
  const country = addressCountry(address);
  const totalQuantity = lines.reduce((sum, line) => sum + lineQuantity(line), 0);
  const total = Number.isFinite(Number(subtotal))
    ? Number(subtotal)
    : linesSubtotal(lines);
  const bulk =
    is_bulk === true ||
    totalQuantity >= BULK_ORDER_MIN_QUANTITY ||
    total >= BULK_ORDER_MIN_SUBTOTAL;
  const isExport = country !== DEFAULT_ORDER_COUNTRY;

  return {
    order_type: isExport ? "export" : bulk ? "bulk" : "local",
    is_bulk: bulk,
    country,
    total_quantity: totalQuantity,
  };
}

module.exports = {
  ORDER_TYPES,
  DEFAULT_ORDER_COUNTRY,
  normalizeCountry,
  addressCountry,
  linesSubtotal,
  classifyOrder,
};
