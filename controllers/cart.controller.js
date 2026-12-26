const Cart = require("../models/Cart");
const Product = require("../models/Product");
const {
  getStoreStatus,
  sendStoreClosed,
  productDisabledMessage,
} = require("../lib/util/storeStatus");

// The option a cart row refers to, looked up on its populated product.
const optionOf = (row) =>
  row.price_option_id
    ? (row.product_id?.price_options?.id(row.price_option_id) ?? null)
    : null;

// Stock a row needs: quantity x the option's units (10kg = 10 units, etc.).
const unitsNeeded = (row, quantity) => quantity * (optionOf(row)?.units ?? 1);

module.exports.addToCart = async (req, res, next) => {
  try {
    const { customer_id, product_id, price_option_id } = req.body;
    if (!customer_id || !product_id) {
      return res
        .status(400)
        .send({ message: "customer_id and product_id are required." });
    }

    const store = await getStoreStatus();
    if (!store.is_open) return sendStoreClosed(res, store.message);

    const product = await Product.findById(product_id);
    if (!product) return res.status(404).send({ message: "Product not found." });
    if (product.is_disabled) {
      return res.status(400).send({
        code: "PRODUCT_DISABLED",
        message: productDisabledMessage(product),
      });
    }
    if (product.out_of_stock) {
      return res
        .status(400)
        .send({ message: `${product.product_name} is out of stock.` });
    }

    // A product with options must be added with one of them.
    let opt = null;
    if (product.price_options?.length) {
      opt = product.price_options.id(price_option_id);
      if (!opt) {
        return res.status(400).send({ message: "Please choose a size/option." });
      }
    }

    // 2kg and 10kg of the same product are different cart rows.
    // `null` also matches rows that have no option.
    let row = await Cart.findOne({
      customer_id,
      product_id,
      price_option_id: opt?._id ?? null,
    });

    const newQuantity = (row?.product_quatity ?? 0) + 1;
    if (newQuantity * (opt?.units ?? 1) > product.product_total) {
      return res.status(400).send({ message: "Not enough stock." });
    }

    if (row) {
      row.product_quatity = newQuantity;
      row.unit_price = opt?.price ?? product.product_price;
      row.price_option_label = opt?.label;
      await row.save();
    } else {
      row = await Cart.create({
        customer_id,
        product_id,
        product_quatity: 1,
        price_option_id: opt?._id ?? null,
        price_option_label: opt?.label,
        unit_price: opt?.price ?? product.product_price,
      });
    }

    return res.status(200).send({ product: row });
  } catch (error) {
    next(error);
  }
};

// Only the product fields the cart UI needs; avoids sending HTML descriptions
// and alternate images on every cart fetch.
const CART_PRODUCT_FIELDS =
  "product_name product_price product_image product_des product_cat " +
  "is_disabled out_of_stock vendor_name vendor_location price_options";

module.exports.getSingleCart = async (req, res, next) => {
  try {
    const { id } = req.params; // customer_id
    const cart = await Cart.find({ customer_id: id })
      .populate("product_id", CART_PRODUCT_FIELDS)
      .sort({ createdAt: 1 });

    // Rows whose product was deleted would crash the frontend.
    return res.status(200).send({ cart: cart.filter((r) => r.product_id) });
  } catch (error) {
    next(error);
  }
};

module.exports.addToQuatity = async (req, res, next) => {
  try {
    const { id } = req.body;
    if (!id) return res.status(400).send({ message: "id is required." });

    const store = await getStoreStatus();
    if (!store.is_open) return sendStoreClosed(res, store.message);

    const row = await Cart.findById(id).populate("product_id");
    if (!row || !row.product_id) {
      return res.status(404).send({ message: "Cart not found." });
    }
    if (row.product_id.is_disabled) {
      return res.status(400).send({
        code: "PRODUCT_DISABLED",
        message: productDisabledMessage(row.product_id),
      });
    }
    if (row.product_id.out_of_stock) {
      return res
        .status(400)
        .send({ message: "Product is currently out of stock." });
    }

    const newQuantity = row.product_quatity + 1;
    if (unitsNeeded(row, newQuantity) > row.product_id.product_total) {
      return res.status(400).send({ message: "Not enough stock." });
    }

    row.product_quatity = newQuantity;
    await row.save();
    return res.status(200).send({ product: row });
  } catch (error) {
    next(error);
  }
};

module.exports.minusToQuatity = async (req, res, next) => {
  try {
    const { id } = req.body;
    if (!id) return res.status(400).send({ message: "id is required." });

    const row = await Cart.findById(id);
    if (!row) return res.status(404).send({ message: "Cart not found." });

    // Going below 1 removes the row; the card treats that as "not in cart".
    if (row.product_quatity <= 1) {
      await row.deleteOne();
      return res.status(200).send({ message: "Removed from cart." });
    }

    row.product_quatity -= 1;
    await row.save();
    return res.status(200).send({ product: row });
  } catch (error) {
    next(error);
  }
};

module.exports.deleteFromCart = async (req, res, next) => {
  try {
    const { id } = req.body;
    if (!id) return res.status(400).send({ message: "id is required." });

    const row = await Cart.findByIdAndDelete(id);
    if (!row) return res.status(404).send({ message: "Cart not found." });
    return res.status(200).send({ message: "Removed from cart." });
  } catch (error) {
    next(error);
  }
};
