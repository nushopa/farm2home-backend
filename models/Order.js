const mongoose = require("mongoose");

const OrderSchema = new mongoose.Schema(
  {
    customer_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Customer",
    },
    amount_paid: {
      type: Number,
    },
    products: {
      type: Array,
      required: true,
    },
    markets: {
      type: Array,
      required: true,
    },
    address: { type: Object },
    delivery_mode: {
      type: String,
      enum: ["standard", "fast"],
      default: "standard",
    },
    branchId: { type: mongoose.Schema.Types.ObjectId, ref: "Branch" },
    order_type: {
      type: String,
      enum: ["local", "bulk", "export"],
      default: "local",
    },
    is_bulk: { type: Boolean, default: false },
    country: { type: String, uppercase: true, trim: true, default: "NG" },
    subtotal: { type: Number, min: 0 },
    service_fee: { type: Number, min: 0 },
    charge: { currency: String, amountMinor: Number, nairaPerUnit: Number },
    delivery_fee: { type: Number, min: 0 },
    total_weight_kg: { type: Number, min: 0 },
    status: { type: String, default: "Processing" },
    orderID: { type: String, trim: true, unique: true },
    distributor_assigned: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Customer",
      default: null,
    },
    driver_assigned: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Drivers",
      default: null,
    },
    pickup_location: { type: String, default: null },
    pickup_duration: { type: String, default: "0min" },
    pickup_distance: { type: String, default: "0km" },
    delivery_duration: { type: String, default: "0min" },
    delivery_distance: { type: String, default: "0km" },
    delivery_code: { type: String },
    product_image: { type: String, default: null },
  },
  { timestamps: true },
);

const order = mongoose.model("Order", OrderSchema);
module.exports = order;
