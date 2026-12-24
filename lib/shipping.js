const ShippingZone = require("../models/ShippingZone");
const { DEFAULT_ORDER_COUNTRY } = require("./orderClassification");
const { countryName } = require("./countries");

const DEFAULT_PACKAGE_WEIGHT_KG = 1;

function parseWeightFromLabel(label) {
  const match = String(label || "").match(/(\d+(?:\.\d+)?)\s*kg\b/i);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** Weight in kg for one unit of an order/cart line. */
function lineWeightKg(line) {
  const explicit = Number(line?.weight_kg);
  if (Number.isFinite(explicit) && explicit > 0) return explicit;
  return (
    parseWeightFromLabel(line?.price_option_label || line?.label) ||
    DEFAULT_PACKAGE_WEIGHT_KG
  );
}

function totalWeightKg(lines = []) {
  const total = lines.reduce((sum, line) => {
    const qty = Number(line?.product_quatity ?? line?.quantity ?? 0);
    return sum + lineWeightKg(line) * (Number.isFinite(qty) && qty > 0 ? qty : 0);
  }, 0);
  return Math.round(total * 1000) / 1000;
}

function billableWeightKg(total, minKg) {
  return Math.max(Number(total) || 0, Number(minKg) || 0);
}

function shippingQuoteForZone(zone, lines = []) {
  const total = totalWeightKg(lines);
  const billable = billableWeightKg(total, zone.minKg);
  const ratePerKg = Number(zone.ratePerKg) || 0;
  const handlingFee = Number(zone.handlingFee) || 0;
  const fee = Math.round(billable * ratePerKg + handlingFee);
  return {
    country: zone.country,
    country_name: countryName(zone.country),
    total_weight_kg: total,
    billable_weight_kg: billable,
    rate_per_kg: ratePerKg,
    handling_fee: handlingFee,
    min_kg: Number(zone.minKg) || 0,
    fee,
  };
}

async function findActiveShippingZone(country) {
  if (!country || country === DEFAULT_ORDER_COUNTRY) return null;
  return ShippingZone.findOne({ country, active: true });
}

function zoneView(zone) {
  const plain = typeof zone?.toObject === "function" ? zone.toObject() : zone;
  if (!plain) return plain;
  return { ...plain, name: countryName(plain.country) };
}

module.exports = {
  DEFAULT_PACKAGE_WEIGHT_KG,
  parseWeightFromLabel,
  lineWeightKg,
  totalWeightKg,
  billableWeightKg,
  shippingQuoteForZone,
  findActiveShippingZone,
  zoneView,
};
