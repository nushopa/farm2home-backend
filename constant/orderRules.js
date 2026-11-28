const parsed = Number(process.env.MIN_ORDER_AMOUNT);
const MIN_ORDER_SUBTOTAL =
  Number.isFinite(parsed) && parsed > 0 ? parsed : 5000;

module.exports = { MIN_ORDER_SUBTOTAL };