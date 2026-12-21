const Product = require("../models/Product");
const Cart = require("../models/Cart");
const Advert = require("../models/Advert");
const IngredientList = require("../models/IngredientList");
const {
  notifyAdminAction,
  notifyCustomerAudience,
} = require("../lib/util/deliverNotification");

// ---------- helpers ----------

// "<p><br></p>" and "<p>&nbsp;</p>" count as empty.
const isEmptyHtml = (html) =>
  !String(html ?? "")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .trim();

// Validates and normalises price options coming from the client.
// Keeps each option's _id so carts and orders still point at the right one.
function sanitizePriceOptions(raw) {
  if (raw === undefined || raw === null) return { options: [] };
  if (!Array.isArray(raw)) return { error: "price_options must be an array." };

  const seen = new Set();
  const options = [];

  for (const o of raw) {
    const label = String(o?.label ?? "").trim();
    const cost_price = Number(o?.cost_price);
    const price = Number(o?.price);
    const units =
      o?.units === undefined || o?.units === "" || o?.units === null
        ? 1
        : Number(o.units);

    if (!label) return { error: "Every price option needs a label." };
    if (seen.has(label.toLowerCase()))
      return { error: `Duplicate price option "${label}".` };
    seen.add(label.toLowerCase());

    if (![cost_price, price, units].every(Number.isFinite) || units <= 0)
      return { error: `Invalid numbers in price option "${label}".` };
    if (price <= cost_price)
      return { error: `"${label}": price must be greater than cost price.` };

    options.push({
      ...(o._id ? { _id: o._id } : {}),
      label,
      cost_price,
      price,
      units,
    });
  }

  return { options };
}

const cheapest = (opts) => opts.reduce((a, b) => (b.price < a.price ? b : a));

// Fields an admin may change through the update endpoint.
const UPDATABLE_FIELDS = [
  "product_name",
  "product_brand_name",
  "product_image",
  "alt_image",
  "product_des",
  "product_price",
  "product_cost_price",
  "product_cat",
  "product_sub_cat",
  "product_sub_sub_cat",
  "product_total",
];

// ---------- handlers ----------

module.exports.getAllProduct = async (req, res, next) => {
  try {
    const { q, search, page = 1, limit = 50 } = req.query;
    const skip = (page - 1) * limit;
    const filter = q ? { product_cat: q } : {};
    // Server-side text search (used by the admin product pickers) so the
    // client never has to download the whole catalogue just to filter it.
    const term = String(search || "").trim().slice(0, 60);
    if (term) {
      const rx = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filter.$or = [
        { product_name: rx },
        { product_brand_name: rx },
        { product_cat: rx },
        { product_sub_cat: rx },
      ];
    }

    const products = await Product.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(parseInt(limit));

    const totalItems = await Product.countDocuments(filter);

    return res.status(200).send({
      products,
      totalItems,
      currentPage: parseInt(page),
      totalPages: Math.ceil(totalItems / limit),
    });
  } catch (error) {
    next(error);
  }
};

module.exports.getSingleProduct = async (req, res, next) => {
  try {
    const { id } = req.params;
    const product = await Product.findById(id);
    return res.status(200).send({ product });
  } catch (error) {
    next(error);
  }
};

module.exports.addProduct = async (io, req, res, next) => {
  try {
    const {
      alt_image,
      product_total,
      product_name,
      product_brand_name,
      product_des,
      product_price,
      product_cat,
      product_sub_cat,
      product_sub_sub_cat,
      product_rate,
      product_image,
      product_cost_price,
      out_of_stock,
      is_disabled,
      price_options,
    } = req.body;

    const { options, error: optionsError } = sanitizePriceOptions(price_options);
    if (optionsError) return res.status(400).send({ message: optionsError });

    // With options, the base price/cost come from the cheapest option.
    const base = options.length ? cheapest(options) : null;
    const finalPrice = base ? base.price : product_price;
    const finalCost = base ? base.cost_price : product_cost_price;

    if (
      !product_name ||
      isEmptyHtml(product_des) ||
      !finalPrice ||
      !product_cat ||
      !product_rate ||
      !product_total ||
      !finalCost
    )
      return res.status(400).send({ message: "Field are required!" });

    const newProduct = await Product.create({
      product_name,
      product_brand_name,
      product_image,
      alt_image,
      product_des,
      product_price: finalPrice,
      product_cost_price: finalCost,
      product_cat,
      product_sub_cat,
      product_sub_sub_cat,
      product_rate,
      product_total,
      price_options: options,
      out_of_stock: out_of_stock ?? false,
      is_disabled: is_disabled ?? false,
    });

    const notificationPayload = {
      category: "new_product",
      title: "New product on Nushopa \ud83d\uded2\ufe0f",
      message: `${newProduct.product_name} just landed \u2014 check it out!`,
      metadata: { productId: newProduct._id.toString() },
      kind: "marketing",
    };
    try {
      await notifyCustomerAudience(io, notificationPayload);
    } catch (notifyErr) {
      console.error("Failed to create/broadcast new-product notification:", notifyErr);
    }
    try {
      await notifyAdminAction(io, {
        ...notificationPayload,
        channels: ["push", "email"],
      });
    } catch (notifyErr) {
      console.error("Failed to notify admins about new product:", notifyErr);
    }

    return res.status(201).send({ data: newProduct });
  } catch (error) {
    next(error);
  }
};

module.exports.removeProduct = async (req, res, next) => {
  try {
    const { id } = req.params;
    await Cart.deleteMany({ product_id: id });
    // An advert pointing at this product must not link to a dead page.
    await Advert.updateMany({ product_id: id }, { $set: { product_id: null } });
    // A deleted product must not linger in ingredient lists.
    await IngredientList.updateMany({}, { $pull: { items: { product_id: id } } });

    await Product.findByIdAndDelete(id)
      .then(() => res.status(200).send({ message: "deleted a product" }))
      .catch(() =>
        res
          .status(400)
          .send({ message: "An error occured please try again later" }),
      );
  } catch (error) {
    next(error);
  }
};

module.exports.updateProduct = async (req, res, next) => {
  try {
    const { id, price_options } = req.body;
    if (!id) return res.status(400).send({ message: "id is required." });

    // Whitelist: only known fields, and only if actually sent.
    const update = {};
    for (const key of UPDATABLE_FIELDS) {
      if (req.body[key] !== undefined) update[key] = req.body[key];
    }

    // An update must never wipe the saved description.
    if (update.product_des !== undefined && isEmptyHtml(update.product_des)) {
      delete update.product_des;
    }

    // price_options: [] clears all options; an array replaces them.
    if (price_options !== undefined) {
      const { options, error } = sanitizePriceOptions(price_options);
      if (error) return res.status(400).send({ message: error });

      update.price_options = options;
      if (options.length) {
        const base = cheapest(options);
        update.product_price = base.price;
        update.product_cost_price = base.cost_price;
      }
    }

    const updatedProduct = await Product.findByIdAndUpdate(
      id,
      { $set: update },
      { new: true, runValidators: true },
    );

    if (!updatedProduct) {
      return res.status(404).send({ message: "Product not found." });
    }

    res.status(200).send({ data: updatedProduct });
  } catch (error) {
    console.error(error);
    res.status(400).send({ message: error.message || "Update failed." });
  }
};

module.exports.toggleStock = async (req, res, next) => {
  try {
    const { id, out_of_stock } = req.body;

    if (!id || typeof out_of_stock !== "boolean") {
      return res
        .status(400)
        .send({ message: "id and a boolean out_of_stock are required." });
    }

    const updatedProduct = await Product.findByIdAndUpdate(
      id,
      { $set: { out_of_stock } },
      { new: true },
    );

    if (!updatedProduct) {
      return res.status(404).send({ message: "Product not found." });
    }

    res.status(200).send({ data: updatedProduct });
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "An unknown error occurred." });
  }
};

// Admin switch: stop (or resume) customers from ordering one product.
module.exports.toggleDisabled = async (req, res, next) => {
  try {
    const { id, is_disabled } = req.body;

    if (!id || typeof is_disabled !== "boolean") {
      return res
        .status(400)
        .send({ message: "id and a boolean is_disabled are required." });
    }

    const updatedProduct = await Product.findByIdAndUpdate(
      id,
      { $set: { is_disabled } },
      { new: true },
    );

    if (!updatedProduct) {
      return res.status(404).send({ message: "Product not found." });
    }

    res.status(200).send({
      message: is_disabled
        ? "Product disabled. Customers can no longer order it."
        : "Product enabled. Customers can order it again.",
      data: updatedProduct,
    });
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "An unknown error occurred." });
  }
};

module.exports.getProductCount = async (req, res, next) => {
  try {
    const totalProducts = await Product.countDocuments();
    return res.status(200).send({ totalProducts });
  } catch (error) {
    next(error);
  }
};