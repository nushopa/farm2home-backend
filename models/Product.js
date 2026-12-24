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
  // Optional shipping weight in kg for this pack size. Falls back to product.weight_kg
  // and then to a kg value in the label (e.g. "10kg") before defaulting to 1kg.
  weight_kg: {
    type: Number,
    min: 0,
    default: undefined,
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
    // Optional: shown on the storefront product card when filled in.
    vendor_name: {
      type: String,
      required: false,
      trim: true,
    },
    vendor_location: {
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
    // Set by the department migration and on every new product.
    departmentId: { type: Schema.Types.ObjectId, ref: "Department" },
    categoryId: { type: Schema.Types.ObjectId, ref: "Categorie" },
    vendorId: { type: Schema.Types.ObjectId, ref: "Vendor" },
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
    // Optional default shipping weight in kg for this product.
    weight_kg: {
      type: Number,
      min: 0,
      default: undefined,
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

ProductSchema.index({ departmentId: 1, createdAt: -1 });
ProductSchema.index({ departmentId: 1, product_cat: 1, createdAt: -1 });

module.exports = model("Product", ProductSchema);
