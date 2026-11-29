const StoreSetting = require("../../models/StoreSetting");

const DEFAULT_CLOSED_MESSAGE =
  "The market is currently closed. Please check back soon.";

/**
 * Reads the storefront switch. A missing document means "open", so existing
 * deployments keep working until an admin closes the market for the first time.
 */
async function getStoreStatus() {
  const doc = await StoreSetting.findOne({ key: "store" }).lean();
  const isOpen = doc ? doc.is_open !== false : true;
  return {
    is_open: isOpen,
    message: isOpen ? "" : doc?.closed_message || DEFAULT_CLOSED_MESSAGE,
    updatedAt: doc?.updatedAt || null,
  };
}

async function setStoreStatus({ is_open, closed_message, updated_by }) {
  const update = { is_open };
  if (typeof closed_message === "string") {
    update.closed_message = closed_message.trim();
  }
  if (updated_by) update.updated_by = updated_by;

  await StoreSetting.findOneAndUpdate(
    { key: "store" },
    { $set: update },
    { upsert: true },
  );
  return getStoreStatus();
}

/**
 * Error thrown by assertStoreOpen. Callers that already map `isValidation`
 * errors to an HTTP response (payment.controller) get the right status for
 * free; everything else can use sendStoreClosed().
 */
function storeClosedError(message) {
  const err = new Error(message || DEFAULT_CLOSED_MESSAGE);
  err.status = 403;
  err.code = "STORE_CLOSED";
  err.isValidation = true;
  return err;
}

async function assertStoreOpen() {
  const status = await getStoreStatus();
  if (!status.is_open) throw storeClosedError(status.message);
  return status;
}

function sendStoreClosed(res, message) {
  return res.status(403).send({
    code: "STORE_CLOSED",
    message: message || DEFAULT_CLOSED_MESSAGE,
  });
}

function productDisabledMessage(product) {
  return `${product?.product_name || "This product"} is currently unavailable for ordering.`;
}

module.exports = {
  DEFAULT_CLOSED_MESSAGE,
  getStoreStatus,
  setStoreStatus,
  storeClosedError,
  assertStoreOpen,
  sendStoreClosed,
  productDisabledMessage,
};
