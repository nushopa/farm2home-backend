const { Schema, model } = require("mongoose");

// One purchasable size/pack of a product, e.g. "10kg" for 3000.
// `units` = how much of product_total one purchase of this option uses
// (10 if stock is counted in kg and this is the 10kg option, 1 if you count bags).
const PriceOptionSchema = new Schema({
  label: {
    type: String,
    required: true,
    trim: true,
  },
  cost_price: {
    type: Number,
    required: true,
    min: 0,
  },
  price: {
    type: Number,
    required: true,
    min: 0,
  },
  units: {
    type: Number,
    default: 1,
    validate: {
      validator: (v) => Number.isFinite(v) && v > 0,
      message: "units must be greater than 0",
    },
  },
});

const ProductSchema = new Schema(
  {
    product_name: {
      type: String,
      required: true,
      trim: true,
    },
    product_brand_name: {
      type: String,
      required: false,
      trim: true,
    },
    product_price: {
      type: Number,
      required: true,
    },
    product_cost_price: {
      type: Number,
      required: true,
    },
    price_options: {
      type: [PriceOptionSchema],
      default: [],
    },
    product_des: {
      type: String,
      trim: true,
      required: true,
    },
    product_image: {
      type: String,
      required: true,
    },
    product_cat: {
      type: String,
      required: true,
    },
    product_sub_cat: {
      type: String,
      required: false,
    },
    product_sub_sub_cat: {
      type: String,
      required: false,
    },
    alt_image: {
      type: Array,
    },
    product_rate: {
      type: Number,
      required: true,
    },
    product_total: {
      type: Number,
      default: 1,
      required: true,
    },
    out_of_stock: {
      type: Boolean,
      default: false,
    },
    is_disabled: {
      type: Boolean,
      default: false,
    },
  },
  { timestamps: true },
);

module.exports = model("Product", ProductSchema);
