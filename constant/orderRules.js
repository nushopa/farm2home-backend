function positiveNumber(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

const MIN_ORDER_SUBTOTAL = positiveNumber(process.env.MIN_ORDER_AMOUNT, 5000);

// An order is bulk when it buys at least this many packs, or when its items
// total at least this amount (naira). Both can be overridden from .env.
const BULK_ORDER_MIN_QUANTITY = positiveNumber(
  process.env.BULK_ORDER_MIN_QUANTITY,
  10,
);
const BULK_ORDER_MIN_SUBTOTAL = positiveNumber(
  process.env.BULK_ORDER_MIN_SUBTOTAL,
  100000,
);

// Orders delivered anywhere else are export (diaspora) orders.
const DEFAULT_ORDER_COUNTRY = "NG";

const SERVICE_CHARGE_RATE = 0.15;

module.exports = {
  MIN_ORDER_SUBTOTAL,
  BULK_ORDER_MIN_QUANTITY,
  BULK_ORDER_MIN_SUBTOTAL,
  DEFAULT_ORDER_COUNTRY,
  SERVICE_CHARGE_RATE,
};
