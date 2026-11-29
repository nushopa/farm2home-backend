const Product = require("../models/Product");
const Cart = require("../models/Cart");
const Advert = require("../models/Advert");
const IngredientList = require("../models/IngredientList");
const {
  notifyAdminAction,
  notifyCustomerAudience,
} = require("../lib/util/deliverNotification");

module.exports.getAllProduct = async (req, res, next) => {
  try {
    const { q, page = 1, limit = 50 } = req.query;
    const skip = (page - 1) * limit;

    if (q) {
      const products = await Product.find({ product_cat: q })
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit));

      const totalItems = await Product.countDocuments({ product_cat: q });

      return res.status(200).send({
        products,
        totalItems,
        currentPage: parseInt(page),
        totalPages: Math.ceil(totalItems / limit),
      });
    }

    const products = await Product.find()
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(parseInt(limit));

    const totalItems = await Product.countDocuments();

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
    } = req.body;

    if (
      !product_name ||
      !product_des ||
      !product_price ||
      !product_cat ||
      !product_rate ||
      !product_total ||
      !product_cost_price
    )
      return res.status(400).send({ message: "Field are required!" });
    const newProduct = await Product.create({
      product_name,
      product_brand_name,
      product_image,
      alt_image,
      product_des,
      product_price,
      product_cat,
      product_sub_cat,
      product_sub_sub_cat,
      product_rate,
      product_total,
      product_cost_price,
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
    // find product in the cart and delete it
    await Cart.find({ product_id: id }).deleteMany();
    // An advert pointing at this product must not link to a dead page.
    await Advert.updateMany({ product_id: id }, { $set: { product_id: null } });
    // ...and a deleted product must not linger in ingredient lists.
    await IngredientList.updateMany({}, { $pull: { items: { product_id: id } } });
    // find the product by ID and delete
    await Product.findByIdAndDelete(id)
      .then((data) => res.status(200).send({ message: "deleted a product" }))
      .catch((error) =>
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
    const { id, ...updateData } = req.body;

    const updatedProduct = await Product.findByIdAndUpdate(
      id,
      { $set: updateData },
      { new: true },
    );

    res.status(200).send({ data: updatedProduct });
  } catch (error) {
    console.error(error);
    res.status(400).send({ error });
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
// Unlike out_of_stock this is a manual "pause ordering" control and is not
// touched by inventory changes.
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
