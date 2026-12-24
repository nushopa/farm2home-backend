const ShippingZone = require("../models/ShippingZone");
const { normalizeCountry, DEFAULT_ORDER_COUNTRY } = require("../lib/orderClassification");
const { zoneView } = require("../lib/shipping");

function parseFee(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function parseZoneBody(body) {
  const country = normalizeCountry(body?.country);
  if (!country) return { error: "Enter a valid 2-letter country code." };
  if (country === DEFAULT_ORDER_COUNTRY) {
    return { error: "Nigeria is served by local delivery; add another shipping country." };
  }

  const ratePerKg = parseFee(body?.ratePerKg, null);
  if (ratePerKg === null) {
    return { error: "Enter a valid non-negative shipping rate per kg." };
  }
  const handlingFee = parseFee(body?.handlingFee, 0);
  if (handlingFee === null) {
    return { error: "Enter a valid non-negative handling fee." };
  }
  const minKg = parseFee(body?.minKg, 10);
  if (minKg === null || minKg < 1) {
    return { error: "Minimum billable weight must be at least 1 kg." };
  }
  const active = typeof body?.active === "boolean" ? body.active : true;

  return { country, ratePerKg, handlingFee, minKg, active };
}

async function listActiveShippingZones(req, res, next) {
  try {
    const zones = await ShippingZone.find({ active: true }).sort({ country: 1 });
    return res.status(200).send({ zones: zones.map(zoneView) });
  } catch (error) {
    return next(error);
  }
}

async function listAllShippingZones(req, res, next) {
  try {
    const zones = await ShippingZone.find().sort({ country: 1 });
    return res.status(200).send({ zones: zones.map(zoneView) });
  } catch (error) {
    return next(error);
  }
}

async function addShippingZone(req, res, next) {
  try {
    const parsed = parseZoneBody(req.body);
    if (parsed.error) return res.status(422).send({ message: parsed.error });

    const existing = await ShippingZone.findOne({ country: parsed.country });
    if (existing) {
      return res.status(409).send({
        message: `Shipping to ${parsed.country} is already configured.`,
      });
    }

    const zone = await ShippingZone.create(parsed);
    return res.status(201).send({ data: zoneView(zone) });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).send({ message: "That shipping country already exists." });
    }
    return next(error);
  }
}

async function updateShippingZone(req, res, next) {
  try {
    const { id } = req.body || {};
    if (typeof id !== "string" || !id) {
      return res.status(422).send({ message: "A shipping country id is required." });
    }

    const parsed = parseZoneBody(req.body);
    if (parsed.error) return res.status(422).send({ message: parsed.error });

    const duplicate = await ShippingZone.findOne({
      country: parsed.country,
      _id: { $ne: id },
    });
    if (duplicate) {
      return res.status(409).send({
        message: `Shipping to ${parsed.country} is already configured.`,
      });
    }

    const zone = await ShippingZone.findByIdAndUpdate(
      id,
      { $set: parsed },
      { new: true, runValidators: true },
    );
    if (!zone) return res.status(404).send({ message: "Shipping country not found." });

    return res.status(200).send({
      message: "Shipping country updated.",
      data: zoneView(zone),
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).send({ message: "That shipping country already exists." });
    }
    return next(error);
  }
}

async function deleteShippingZone(req, res, next) {
  try {
    const zone = await ShippingZone.findByIdAndDelete(req.params.id);
    if (!zone) return res.status(404).send({ message: "Shipping country not found." });
    return res.status(200).send({ message: "Shipping country removed." });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  listActiveShippingZones,
  listAllShippingZones,
  addShippingZone,
  updateShippingZone,
  deleteShippingZone,
};
