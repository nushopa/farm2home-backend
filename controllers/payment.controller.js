const { recordQualifiedOrder } = require("../lib/referral");
const crypto = require("crypto");
const axios = require("axios");
const Order = require("../models/Order");
const PendingOrder = require("../models/PendingOrder");
const Product = require("../models/Product");
const { priceOf } = require("../lib/pricing");
const {
  findActiveShippingZone,
  shippingQuoteForZone,
  totalWeightKg,
  lineWeightKg,
} = require("../lib/shipping");
const { countryName } = require("../lib/countries");
const Cart = require("../models/Cart");
const PriceList = require("../models/PriceList");
const DeliveryQuote = require("../models/DeliveryQuote");
const { notifyOrderPlaced } = require("../lib/util/notifyOrderPlaced");
const { recordOrderPlacedAnalytics } = require("../lib/util/analytics");
const { MIN_ORDER_SUBTOTAL, SERVICE_CHARGE_RATE } = require("../constant/orderRules");
const { classifyOrder, linesSubtotal } = require("../lib/orderClassification");
const { assertStoreOpen } = require("../lib/util/storeStatus");

const SQUAD_SECRET_KEY = (process.env.SQUAD_SECRET_KEY || "").trim();
const SQUAD_BASE_URL = (process.env.SQUAD_BASE_URL || "")
  .trim()
  .replace(/\/+$/, "");

const FRONTEND_URL = (process.env.F_URL || "").trim().replace(/\/+$/, "");
const MOBILE_APP_SCHEME = (process.env.MOBILE_APP_SCHEME || "").trim();

const PAYMENT_CHANNELS = ["card", "transfer", "ussd"];


(function checkSquadConfig() {
  if (!SQUAD_SECRET_KEY || !SQUAD_BASE_URL) {
    console.error(
      "[squad] SQUAD_SECRET_KEY or SQUAD_BASE_URL is missing. " +
        "Make sure require('dotenv').config() is the FIRST line of server.js " +
        "and the variable names match exactly.",
    );
    return;
  }

  const keyIsSandbox = SQUAD_SECRET_KEY.startsWith("sandbox_");
  const urlIsSandbox = SQUAD_BASE_URL.includes("sandbox");

  if (/^(sandbox_)?pk_/.test(SQUAD_SECRET_KEY)) {
    console.error(
      "[squad] SQUAD_SECRET_KEY looks like a PUBLIC key (pk_). Use the secret key (sk_).",
    );
  }
  if (keyIsSandbox !== urlIsSandbox) {
    console.error(
      `[squad] Key/base URL mismatch: key is ${keyIsSandbox ? "SANDBOX" : "LIVE"} ` +
        `but base URL is ${urlIsSandbox ? "SANDBOX" : "LIVE"} (${SQUAD_BASE_URL}). ` +
        "Sandbox: https://sandbox-api-d.squadco.com  Live: https://api-d.squadco.com",
    );
  }

  console.log("[squad] config loaded", {
    baseUrl: SQUAD_BASE_URL,
    keyPrefix: SQUAD_SECRET_KEY.slice(0, 11),
    keyLength: SQUAD_SECRET_KEY.length,
    frontendUrl: FRONTEND_URL || "(not set)",
  });
})();

const squadHeaders = () => ({ Authorization: `Bearer ${SQUAD_SECRET_KEY}` });

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function isSuccessStatus(status) {
  return String(status || "").toLowerCase() === "success";
}

function isTerminalFailureStatus(status) {
  const normalized = String(status || "").toLowerCase();
  return normalized === "failed" || normalized === "abandoned";
}

function isSquadAuthError(error) {
  const status = error?.response?.status;
  const message = String(error?.response?.data?.message || "").toLowerCase();
  return (
    status === 401 || status === 403 || message.includes("authentication")
  );
}

function buildCallbackUrl(base, reference) {
  try {
    return new URL(`/order-status/${reference}`, base).toString();
  } catch {
    console.error(
      `[squad] F_URL "${base}" is not a valid absolute URL (it needs https://). Omitting callback_url.`,
    );
    return undefined;
  }
}

function validationError(message, status = 422) {
  const err = new Error(message);
  err.status = status;
  err.isValidation = true;
  return err;
}

/* ------------------------------------------------------------------ */
/* Pending order                                                       */
/* ------------------------------------------------------------------ */

async function buildPendingOrder(
  customer_id,
  address,
  delivery_quote_id,
  options = {},
) {
  // Market closed by an admin: no new payment may be started.
  // (Payments already in flight are still fulfilled in fulfillOrder — the
  // customer has paid, so that path deliberately skips this check.)
  await assertStoreOpen();

  let orderAddress = address;
  let deliveryMode = "standard";
  let quotedDeliveryFee;

  if (delivery_quote_id) {
    const quote = await DeliveryQuote.findOne({
      _id: delivery_quote_id,
      customer_id,
      expiresAt: { $gt: new Date() },
    });
    if (!quote) {
      throw validationError(
        "The delivery quote has expired or is invalid. Please refresh checkout.",
      );
    }
    orderAddress = quote.address;
    deliveryMode = quote.delivery_mode;
    quotedDeliveryFee = quote.delivery_fee;
  }

  const cartItems = await Cart.find({ customer_id }).populate("product_id");
  if (!cartItems.length) {
    throw validationError("Cart is empty.", 400);
  }

  // A product deleted after being added to the cart populates as null.
  if (cartItems.some((item) => !item.product_id)) {
    throw validationError(
      "A product in your cart is no longer available. Please review your cart.",
    );
  }

  // A product an admin has disabled can't be ordered, even if it was added
  // to the cart earlier.
  const disabledItem = cartItems.find((item) => item.product_id.is_disabled);
  if (disabledItem) {
    throw validationError(
      `${disabledItem.product_id.product_name} is currently unavailable for ordering. ` +
        "Please remove it from your cart to continue.",
      400,
    );
  }

  // Charge the size the customer picked, not the product's cheapest price.
  const lines = cartItems.map((item) => {
    const picked = priceOf(item.product_id, item.price_option_id);
    return {
      product_id: item.product_id._id,
      product_quatity: item.product_quatity,
      product_name: item.product_id.product_name,
      unit_price: picked.price,
      units: picked.units,
      weight_kg: picked.weightKg,
      line_weight_kg: picked.weightKg * (Number(item.product_quatity) || 0),
      price_option_id: picked.optionId,
      price_option_label: picked.label,
    };
  });
  const subtotal = lines.reduce((sum, l) => sum + l.unit_price * l.product_quatity, 0);
  const classification = classifyOrder({
    lines,
    subtotal,
    address: orderAddress,
    is_bulk: options.is_bulk,
  });

  let deliveryFee = Number(quotedDeliveryFee);
  if (!Number.isFinite(deliveryFee)) {
    if (classification.order_type === "export") {
      const zone = await findActiveShippingZone(classification.country);
      if (!zone) {
        throw validationError(
          `Shipping is not available to ${countryName(classification.country)} yet.`,
        );
      }
      deliveryFee = shippingQuoteForZone(zone, lines).fee;
    } else {
      const city = typeof orderAddress?.city === "string" ? orderAddress.city.trim() : "";
      if (!city) {
        throw validationError("A delivery city is required.");
      }

      const deliveryPrice = await PriceList.findOne({ city });
      if (
        !deliveryPrice ||
        !Number.isFinite(deliveryPrice.estimatePrice) ||
        deliveryPrice.estimatePrice < 0
      ) {
        throw validationError("Delivery is not available in the selected city.");
      }
      deliveryFee = deliveryPrice.estimatePrice;
    }
  }

  if (!Number.isFinite(deliveryFee) || deliveryFee < 0) {
    throw validationError("Could not calculate the delivery fee.");
  }

  const subservice = Math.round(subtotal * SERVICE_CHARGE_RATE);
  if (subtotal < MIN_ORDER_SUBTOTAL) {
    const shortBy = MIN_ORDER_SUBTOTAL - subtotal;
    throw validationError(
      `The minimum order is \u20A6${MIN_ORDER_SUBTOTAL.toLocaleString("en-NG")}. ` +
        `Your items total \u20A6${subtotal.toLocaleString("en-NG")} \u2014 ` +
        `please add \u20A6${shortBy.toLocaleString("en-NG")} more to continue.`,
    );
  }

  const amount = Math.round(subtotal + deliveryFee + subservice);

  if (!Number.isFinite(amount) || amount <= 0) {
    console.error("[squad] Invalid order amount", {
      subtotal,
      deliveryFee,
      subservice,
      amount,
    });
    throw validationError("Could not calculate the order total.");
  }

  const pending = await PendingOrder.create({
    customer_id,
    address: orderAddress,
    delivery_mode: deliveryMode,
    delivery_fee: deliveryFee,
    total_weight_kg: totalWeightKg(lines),
    subtotal,
    service_fee: subservice,
    order_type: classification.order_type,
    is_bulk: classification.is_bulk,
    country: classification.country,
    products: lines,
    amount,
    status: "pending",
  });

  return pending;
}

/* ------------------------------------------------------------------ */
/* Initialise payment                                                  */
/* ------------------------------------------------------------------ */

async function initializeTransaction(req, res) {
  const {
    customer_id,
    address,
    delivery_quote_id,
    platform,
    callback_url,
    is_bulk,
  } = req.body;

  if (!req.userId || !req.customer) {
    return res.status(401).send({ message: "A valid customer session is required." });
  }
  if (!address) {
    return res.status(422).send({ message: "A delivery address is required." });
  }

  // Never use a client-supplied customer ID or email as payment identity.
  if (customer_id && String(req.userId) !== String(customer_id)) {
    return res.status(403).send({
      message: "You can only start a payment for your own account.",
    });
  }

  const customer = req.customer;
  if (!customer || customer.role !== 2001 || !customer.email) {
    return res.status(403).send({ message: "A valid customer account is required to make a payment." });
  }
  const customerId = customer._id;
  const customerEmail = customer.email;

  if (!SQUAD_SECRET_KEY || !SQUAD_BASE_URL) {
    console.error("[squad] Cannot initialise: credentials are not configured.");
    return res.status(500).send({
      message: "Payments are temporarily unavailable. Please contact support.",
    });
  }

  // Declared outside try so the catch block can mark it failed.
  let pending = null;
  let squadPayload = null;

  try {
    pending = await buildPendingOrder(customerId, address, delivery_quote_id, {
      is_bulk: is_bulk === true || is_bulk === "true",
    });
    const reference = pending._id.toString();

    squadPayload = {
      amount: pending.amount * 100, // kobo
      email: customerEmail,
      currency: "NGN",
      initiate_type: "inline",
      transaction_ref: reference,
      payment_channels: PAYMENT_CHANNELS,
    };

    // The client only tells us *which kind* of redirect it needs.
    let cb;
    if (platform === "mobile" && MOBILE_APP_SCHEME) {
      cb = `${MOBILE_APP_SCHEME}://order-status/${reference}`;
    } else if (FRONTEND_URL) {
      cb = buildCallbackUrl(FRONTEND_URL, reference);
    } else if (callback_url) {
      cb = callback_url;
    }
    if (cb) squadPayload.callback_url = cb;

    if (!Number.isInteger(squadPayload.amount) || squadPayload.amount <= 0) {
      throw validationError("Could not calculate the order total.");
    }

    const squadRes = await axios.post(
      `${SQUAD_BASE_URL}/transaction/initiate`,
      squadPayload,
      { headers: squadHeaders(), timeout: 20000 },
    );

    const data = squadRes.data?.data;
    if (!data?.checkout_url) {
      throw new Error("Squad response did not include a checkout_url.");
    }

    return res.status(200).send({
      reference,
      amount: pending.amount,
      order_type: pending.order_type,
      is_bulk: pending.is_bulk,
      country: pending.country,
      checkout_url: data.checkout_url,
    });
  } catch (error) {
    // Don't leave orphaned "pending" documents behind for failed attempts.
    if (pending?._id) {
      try {
        await PendingOrder.findOneAndUpdate(
          { _id: pending._id, status: "pending" },
          { status: "failed" },
        );
      } catch (cleanupErr) {
        console.error("[squad] Failed to mark pending order failed:", cleanupErr);
      }
    }

    if (error.isValidation) {
      return res.status(error.status || 400).send({
        message: error.message,
        ...(error.code ? { code: error.code } : {}),
      });
    }

    console.error("initializeTransaction error:", {
      httpStatus: error?.response?.status,
      squad: error?.response?.data,
      error: error?.response ? undefined : error.message,
      sent: squadPayload
        ? { ...squadPayload, email: "[redacted]" }
        : "(payload not built)",
    });

    if (isSquadAuthError(error)) {
      console.error(
        "[squad] AUTHENTICATION FAILED. Check: (1) .env is loaded, (2) the key is the SECRET key, " +
          "(3) sandbox key <-> sandbox URL / live key <-> live URL, (4) the key was not regenerated.",
      );
      // Don't leak provider/config details to the browser.
      return res.status(500).send({
        message: "Payments are temporarily unavailable. Please contact support.",
      });
    }

    const squadMessage = error?.response?.data?.message;
    return res.status(500).send({
      message: squadMessage || "Could not start payment.",
    });
  }
}

/* ------------------------------------------------------------------ */
/* Webhook                                                             */
/* ------------------------------------------------------------------ */

async function squadWebhook(req, res) {
  const signature = req.headers["x-squad-signature"];

  if (!req.rawBody) {
    console.error(
      "squadWebhook: req.rawBody missing — check express.json() verify hook in server.js.",
    );
    return res.status(500).send("Server misconfiguration");
  }

  if (!signature) {
    return res.status(401).send("Missing signature");
  }

  const expected = crypto
    .createHmac("sha512", SQUAD_SECRET_KEY)
    .update(req.rawBody)
    .digest("hex")
    .toUpperCase();

  const provided = signature.toUpperCase();

  const signatureIsValid =
    expected.length === provided.length &&
    crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(provided));

  if (!signatureIsValid) {
    return res.status(401).send("Invalid signature");
  }

  const event = req.body; // already parsed by express.json()

  try {
    if (event.Event === "charge_successful") {
      const body = event.Body || {};
      await fulfillOrder(
        body.transaction_ref,
        body.amount,
        body.transaction_status,
      );
    } else if (
      event.Event === "charge_failed" ||
      event.Event === "transfer_failed" ||
      event.Event === "transfer_reversed"
    ) {
      const body = event.Body || {};
      await markPendingFailed(body.transaction_ref);
    } else {
      console.log("squadWebhook: unhandled event type", event.Event);
    }
  } catch (err) {
    console.error("Webhook handling error:", err);
  }

  return res.sendStatus(200);
}

async function markPendingFailed(reference) {
  if (!reference) return;
  const existingOrder = await Order.findOne({ orderID: reference });
  if (existingOrder) return;

  const pending = await PendingOrder.findById(reference);
  if (!pending) {
    console.error(
      `markPendingFailed: no pending order for reference ${reference}`,
    );
    return;
  }
  if (pending.status === "pending") {
    pending.status = "failed";
    await pending.save();
  }
}

/* ------------------------------------------------------------------ */
/* Stock                                                               */
/* ------------------------------------------------------------------ */

// Runs once per paid order: only the caller that claimed the pending order
// reaches it. The customer has already paid, so a failure is logged, not thrown.
async function deductStock(lines = [], reference) {
  for (const line of lines) {
    const units = line.product_quatity * (line.units ?? 1);
    try {
      const result = await Product.updateOne(
        { _id: line.product_id, product_total: { $gte: units } },
        { $inc: { product_total: -units } },
      );
      if (!result.modifiedCount) {
        console.error(`[stock] Short on paid order ${reference}: ${line.product_name}`);
      }
    } catch (error) {
      console.error(`[stock] Update failed on paid order ${reference}:`, error);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Fulfilment                                                          */
/* ------------------------------------------------------------------ */

async function fulfillOrder(reference, verifiedAmountKobo, status) {
  const existingOrder = await Order.findOne({ orderID: reference });
  if (existingOrder) return existingOrder;

  if (!isSuccessStatus(status)) {
    await PendingOrder.findOneAndUpdate(
      { _id: reference, status: "pending" },
      { status: "failed" },
    );
    return null;
  }

  const pending = await PendingOrder.findOneAndUpdate(
    { _id: reference, status: "pending" },
    { status: "processing" },
    { new: true },
  );

  if (!pending) {
    const raceOrder = await Order.findOne({ orderID: reference });
    if (raceOrder) return raceOrder;

    const stillExists = await PendingOrder.findById(reference);
    if (!stillExists) {
      throw new Error(`No pending order for reference ${reference}`);
    }
    return null;
  }

  if (Number(verifiedAmountKobo) !== pending.amount * 100) {
    console.error(
      `Amount mismatch for ${reference}: expected ${pending.amount * 100}, got ${verifiedAmountKobo}. Flagging for review instead of fulfilling.`,
    );
    pending.status = "flagged_for_review";
    await pending.save();
    return null;
  }

  const deliveryCode = crypto.randomBytes(4).toString("hex").toUpperCase();

  // Older pending orders predate the stored classification, so derive it
  // again when it is missing.
  const pendingSubtotal = Number.isFinite(Number(pending.subtotal))
    ? Number(pending.subtotal)
    : linesSubtotal(pending.products);
  const pendingDeliveryFee = Number(pending.delivery_fee) || 0;
  const pendingServiceFee = Number.isFinite(Number(pending.service_fee))
    ? Number(pending.service_fee)
    : Math.max(
        (Number(pending.amount) || 0) - pendingSubtotal - pendingDeliveryFee,
        0,
      );
  const classification = classifyOrder({
    lines: pending.products,
    subtotal: pendingSubtotal,
    address: pending.address,
    is_bulk: pending.is_bulk === true,
  });

  const order = await Order.create({
    orderID: reference,
    address: pending.address,
    delivery_mode: pending.delivery_mode,
    delivery_fee: pending.delivery_fee,
    total_weight_kg: Number.isFinite(Number(pending.total_weight_kg))
      ? Number(pending.total_weight_kg)
      : totalWeightKg(pending.products),
    subtotal: pendingSubtotal,
    service_fee: pendingServiceFee,
    order_type: pending.order_type || classification.order_type,
    is_bulk:
      typeof pending.is_bulk === "boolean"
        ? pending.is_bulk
        : classification.is_bulk,
    country: pending.country || classification.country,
    products: pending.products,
    customer_id: pending.customer_id,
    amount_paid: pending.amount,
    delivery_code: deliveryCode,
  });

  pending.status = "fulfilled";
  await pending.save();
  await deductStock(pending.products, reference);
  await Cart.deleteMany({ customer_id: pending.customer_id });
  try {
    await notifyOrderPlaced(null, order);
  } catch (error) {
    console.error("Failed to notify order recipients:", error);
  }

  // The order is paid and verified: if this customer was referred, their
  // referral now counts toward the referrer's reward. Must never fail the order.
  try {
    await recordQualifiedOrder(order, null);
  } catch (error) {
    console.error("Failed to record referral qualification:", error);
  }

  // Analytics must never block or fail a paid order.
  try {
    await recordOrderPlacedAnalytics(order);
  } catch (error) {
    console.error("Failed to record order analytics:", error);
  }

  return order;
}

/* ------------------------------------------------------------------ */
/* Order status (polled by the frontend)                               */
/* ------------------------------------------------------------------ */

async function getOrderStatus(req, res) {
  const reference = String(req.params.reference || "");
  if (!/^[a-f\d]{24}$/i.test(reference)) {
    return res.status(404).send({ status: "not_found" });
  }

  try {
    const order = await Order.findOne({
      orderID: reference,
      customer_id: req.userId,
    });
    if (order) return res.status(200).send({ status: "fulfilled", order });

    let pending = await PendingOrder.findOne({
      _id: reference,
      customer_id: req.userId,
    });
    if (!pending) return res.status(404).send({ status: "not_found" });

    if (pending.status === "pending") {
      try {
        const verifyRes = await axios.get(
          `${SQUAD_BASE_URL}/transaction/verify/${reference}`,
          { headers: squadHeaders(), timeout: 20000 },
        );
        const verifyData = verifyRes.data?.data;

        if (isSuccessStatus(verifyData?.transaction_status)) {
          const fulfilled = await fulfillOrder(
            reference,
            verifyData.transaction_amount,
            verifyData.transaction_status,
          );
          if (fulfilled) {
            return res
              .status(200)
              .send({ status: "fulfilled", order: fulfilled });
          }
        } else if (isTerminalFailureStatus(verifyData?.transaction_status)) {
          pending.status = "failed";
          await pending.save();
        }
      } catch (verifyErr) {
        console.error(
          "getOrderStatus verify fallback error:",
          verifyErr?.response?.data || verifyErr,
        );
      }
    }

    pending = await PendingOrder.findOne({
      _id: reference,
      customer_id: req.userId,
    });
    return res
      .status(200)
      .send({ status: pending ? pending.status : "not_found" });
  } catch (error) {
    console.error("getOrderStatus error:", error);
    return res
      .status(500)
      .send({ message: "Could not retrieve order status." });
  }
}

module.exports = {
  initializeTransaction,
  squadWebhook,
  getOrderStatus,
};
