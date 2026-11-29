const mongoose = require("mongoose");
const Advert = require("../models/Advert");
const Product = require("../models/Product");
const cloud = require("../config/cloud");
const cloudinary = require("cloudinary").v2;
const {
  notifyAdminAction,
  notifyCustomerAudience,
} = require("../lib/util/deliverNotification");

// Only what the storefront needs to link an ad to a product.
const PRODUCT_FIELDS = "product_name out_of_stock is_disabled";

/**
 * Normalises the optional `product_id` form field.
 *  - undefined            -> { skip: true }   (leave as is)
 *  - "" / "null"          -> { value: null }  (no linked product)
 *  - a real product id    -> { value: id }
 *  - anything else        -> { error }
 */
async function resolveProductId(raw) {
  if (raw === undefined) return { skip: true };
  const id = typeof raw === "string" ? raw.trim() : raw;
  if (id === "" || id === "null" || id === null) return { value: null };
  if (!mongoose.isValidObjectId(id)) {
    return { error: "The selected product is invalid." };
  }
  const exists = await Product.exists({ _id: id });
  if (!exists) return { error: "The selected product no longer exists." };
  return { value: id };
}

const ADVERT_TYPES = ["normal", "promotion"];

/** undefined -> skip, valid -> { value }, anything else -> { error } */
function resolveType(raw) {
  if (raw === undefined) return { skip: true };
  const type = typeof raw === "string" ? raw.trim().toLowerCase() : raw;
  if (!ADVERT_TYPES.includes(type)) {
    return { error: 'Advert type must be "normal" or "promotion".' };
  }
  return { value: type };
}

// Admin UI reads `message`; older callers read `error`. Send both.
const fail = (res, status, text) =>
  res.status(status).json({ message: text, error: text });

async function uploadAdvert(io, req, res) {
  try {
    if (!req.file) {
      return fail(res, 400, "Image file is required");
    }

    if (!req.body.title || req.body.title.trim() === "") {
      return fail(res, 400, "Title is required");
    }

    const type = resolveType(req.body.type);
    if (type.error) return fail(res, 400, type.error);
    const advertType = type.skip ? "normal" : type.value;

    const product = await resolveProductId(req.body.product_id);
    if (product.error) return fail(res, 400, product.error);
    // Only promotions can link a product, and it is optional: a promotion can
    // be any announcement (a sale, an event, a notice) with no product behind it.
    const productId =
      advertType === "promotion" && !product.skip ? product.value : null;

    const result = await cloud(req.file.buffer);

    if (!result || !result.secure_url) {
      return fail(res, 500, "Error uploading advert to Cloudinary");
    }

    const advert = new Advert({
      imageUrl: result.secure_url,
      publicId: result.public_id,
      title: req.body.title.trim(),
      type: advertType,
      product_id: productId,
    });

    await advert.save();
    await advert.populate("product_id", PRODUCT_FIELDS);

    const notificationPayload = {
      category: "marketing",
      title:
        advertType === "promotion"
          ? "New promotion on Nushopa"
          : "New advert on Nushopa",
      message: `${advert.title} is now available.`,
      metadata: {
        advertId: advert._id.toString(),
        ...(advert.product_id
          ? { productId: String(advert.product_id._id ?? advert.product_id) }
          : {}),
      },
      kind: "marketing",
    };
    try {
      await notifyCustomerAudience(io, notificationPayload);
    } catch (notifyErr) {
      console.error("Failed to notify customers about new advert:", notifyErr);
    }
    try {
      await notifyAdminAction(io, {
        ...notificationPayload,
        channels: ["push", "email"],
      });
    } catch (notifyErr) {
      console.error("Failed to notify admins about new advert:", notifyErr);
    }
    return res.status(200).json({
      message: "Advert uploaded successfully",
      advert,
    });
  } catch (error) {
    console.error("uploadAdvert error:", error);
    fail(res, 500, error.message || "Error uploading advert");
  }
}

async function getAdverts(req, res) {
  try {
    // product_id is populated so the storefront popup can route straight to
    // the product. It is null when no product is linked or it was deleted.
    // ?type=promotion -> popup promotions, ?type=normal -> carousel banners
    // (adverts without a type count as normal), no type -> everything.
    const type = resolveType(req.query.type);
    if (type.error) return fail(res, 400, type.error);
    const filter = type.skip
      ? {}
      : type.value === "promotion"
        ? { type: "promotion" }
        : { type: { $ne: "promotion" } };

    const adverts = await Advert.find(filter)
      .sort({ createdAt: -1 })
      .populate("product_id", PRODUCT_FIELDS);
    res.status(200).json(adverts);
  } catch (error) {
    console.error("getAdverts error:", error);
    fail(res, 500, "Error fetching adverts");
  }
}

async function editAdvert(req, res) {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return fail(res, 404, "Advert not found");
    }
    const advert = await Advert.findById(id);

    if (!advert) {
      return fail(res, 404, "Advert not found");
    }

    const type = resolveType(req.body.type);
    if (type.error) return fail(res, 400, type.error);
    const product = await resolveProductId(req.body.product_id);
    if (product.error) return fail(res, 400, product.error);

    const nextType = type.skip ? advert.type || "normal" : type.value;
    const nextProduct = product.skip ? advert.product_id : product.value;

    if (req.body.title && req.body.title.trim() !== "") {
      advert.title = req.body.title.trim();
    }
    advert.type = nextType;
    // A product is optional for promotions; normal banners never link one.
    advert.product_id = nextType === "promotion" ? nextProduct || null : null;

    if (req.file) {
      // Upload the replacement first so a failed upload never leaves the
      // advert without an image.
      const result = await cloud(req.file.buffer);
      if (!result || !result.secure_url) {
        return fail(res, 500, "Error uploading new image to Cloudinary");
      }

      if (advert.publicId) {
        await cloudinary.uploader.destroy(advert.publicId);
      }

      advert.imageUrl = result.secure_url;
      advert.publicId = result.public_id;
    }

    await advert.save();
    await advert.populate("product_id", PRODUCT_FIELDS);
    return res.status(200).json({
      message: "Advert updated successfully",
      advert,
    });
  } catch (error) {
    console.error("editAdvert error:", error);
    fail(res, 500, "Error updating advert");
  }
}

async function deleteAdvert(req, res) {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return fail(res, 404, "Advert not found");
    }
    const advert = await Advert.findById(id);

    if (!advert) {
      return fail(res, 404, "Advert not found");
    }

    // Delete from Cloudinary using saved public_id
    if (advert.publicId) {
      await cloudinary.uploader.destroy(advert.publicId);
    }

    await Advert.findByIdAndDelete(id);
    return res.status(200).json({ message: "Advert deleted successfully" });
  } catch (error) {
    console.error("deleteAdvert error:", error);
    fail(res, 500, "Error deleting advert");
  }
}

module.exports = {
  uploadAdvert,
  getAdverts,
  editAdvert,
  deleteAdvert,
};
