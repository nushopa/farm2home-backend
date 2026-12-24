const CheckOut = require("../models/CheckOut");
const PriceList = require("../models/PriceList");
const Cart = require("../models/Cart");
const { priceOf } = require("../lib/pricing");
const { findActiveShippingZone, totalWeightKg } = require("../lib/shipping");
const { countryName } = require("../lib/countries");
const {
  DEFAULT_ORDER_COUNTRY,
  normalizeCountry,
  classifyOrder,
} = require("../lib/orderClassification");
const {
  SERVICE_CHARGE_RATE,
  MIN_ORDER_SUBTOTAL,
  BULK_ORDER_MIN_QUANTITY,
  BULK_ORDER_MIN_SUBTOTAL,
} = require("../constant/orderRules");

async function orderPreview(req, res, next) {
  const { customer_id, address, is_bulk } = req.body || {};
  const customerId = customer_id || req.userId;

  if (!req.userId) {
    return res.status(401).send({ message: "A valid customer session is required." });
  }
  if (String(req.userId) !== String(customerId)) {
    return res.status(403).send({
      message: "You can only preview an order for your own account.",
    });
  }

  try {
    const cartItems = await Cart.find({ customer_id: customerId }).populate(
      "product_id",
    );
    const lines = [];
    for (const item of cartItems) {
      if (!item.product_id || item.product_id.is_disabled) continue;
      try {
        const picked = priceOf(item.product_id, item.price_option_id);
        lines.push({
          product_quatity: item.product_quatity,
          unit_price: picked.price,
          units: picked.units,
          weight_kg: picked.weightKg,
          price_option_label: picked.label,
        });
      } catch {
        // A line with a removed size option can't be priced; leave it out.
      }
    }

    const subtotal = lines.reduce(
      (sum, line) => sum + line.unit_price * (Number(line.product_quatity) || 0),
      0,
    );
    const service_fee = Math.round(subtotal * SERVICE_CHARGE_RATE);
    const classification = classifyOrder({
      lines,
      subtotal,
      address,
      is_bulk: is_bulk === true || is_bulk === "true",
    });

    return res.status(200).send({
      order_type: classification.order_type,
      is_bulk: classification.is_bulk,
      is_export: classification.order_type === "export",
      country: classification.country,
      total_quantity: classification.total_quantity,
      total_weight_kg: totalWeightKg(lines),
      subtotal,
      service_fee,
      service_fee_rate: SERVICE_CHARGE_RATE,
      min_order_subtotal: MIN_ORDER_SUBTOTAL,
      bulk_rule: {
        min_quantity: BULK_ORDER_MIN_QUANTITY,
        min_subtotal: BULK_ORDER_MIN_SUBTOTAL,
      },
      currency: "NGN",
    });
  } catch (error) {
    return next(error);
  }
}

async function addAdress(req, res, next) {
  const {
    first_name,
    address,
    last_name,
    email,
    customer_id,
    phone_number,
    state,
    city,
    country,
    additional_phone_number,
    directions,
  } = req.body;

  if (
    !first_name ||
    !address ||
    !last_name ||
    !customer_id ||
    !email ||
    !phone_number ||
    !state ||
    !city
  ) {
    return res.status(422).send({ message: "All fields are required!" });
  }

  const normalizedCountry = country
    ? normalizeCountry(country)
    : DEFAULT_ORDER_COUNTRY;
  if (country && !normalizedCountry) {
    return res.status(422).send({ message: "Invalid country." });
  }

  try {
    const isLocal = normalizedCountry === DEFAULT_ORDER_COUNTRY;

    if (isLocal) {
      const cityPrice = await PriceList.findOne({ city });
      if (!cityPrice) {
        return res.status(422).send({
          message: "Delivery is not available in the selected city.",
        });
      }

      await CheckOut.create({
        customer_id,
        address,
        directions,
        first_name,
        last_name,
        email,
        phone_number,
        state,
        city,
        country: normalizedCountry,
        additional_phone_number,
      });

      return res.status(200).send({
        price: cityPrice.estimatePrice,
        estimatePrice: cityPrice.estimatePrice,
        country: normalizedCountry,
      });
    }

    const zone = await findActiveShippingZone(normalizedCountry);
    if (!zone) {
      return res.status(422).send({
        message: `Shipping is not available to ${countryName(normalizedCountry)} yet.`,
      });
    }

    await CheckOut.create({
      customer_id,
      address,
      directions,
      first_name,
      last_name,
      email,
      phone_number,
      state,
      city,
      country: normalizedCountry,
      additional_phone_number,
    });

    return res.status(200).send({
      price: 0,
      estimatePrice: 0,
      country: normalizedCountry,
      shippingOnly: true,
    });
  } catch (error) {
    next(error);
  }
}

async function addressBook(req, res, next) {
  const { id } = req.params;
  const checkouts = await CheckOut.find({ customer_id: id });
  const checkout = checkouts.map((p) => ({
    address: p.address,
    first_name: p.first_name,
    last_name: p.last_name,
    email: p.email,
    phone_number: p.phone_number,
    state: p.state,
    city: p.city,
    country: p.country || DEFAULT_ORDER_COUNTRY,
    additional_phone_number: p.additional_phone_number,
    directions: p.directions,
    doc_id: p._id,
  }));

  return res.status(200).send({ checkout });
}

async function deleteAddress(req, res, next) {
  const { id } = req.params;

  try {
    const deletedAddress = await CheckOut.findByIdAndDelete(id);

    if (!deletedAddress) {
      return res.status(404).send({ message: "Address not found!" });
    }

    return res.status(200).send({ message: "Address deleted successfully!" });
  } catch (error) {
    return res
      .status(500)
      .send({ message: "An error occurred while deleting the address." });
  }
}

module.exports = { addAdress, addressBook, deleteAddress, orderPreview };
