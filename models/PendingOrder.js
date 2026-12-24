const mongoose = require("mongoose");
const { Schema } = mongoose;

const pendingOrderSchema = new Schema(
  {
    customer_id: {
      type: Schema.Types.ObjectId,
      ref: "Customer",
      required: true,
    },
    address: {
      type: Object,
      required: true,
    },
    products: [
      {
        product_id: { type: Schema.Types.ObjectId, ref: "Product" },
        product_quatity: Number,
        product_name: String,
        unit_price: { type: Number, min: 0 },
        units: { type: Number, default: 1 },
        weight_kg: { type: Number, min: 0 },
        line_weight_kg: { type: Number, min: 0 },
        price_option_id: { type: Schema.Types.ObjectId },
        price_option_label: String,
      },
    ],
    amount: {
      type: Number,
      required: true,
    },
    delivery_mode: {
      type: String,
      enum: ["standard", "fast"],
      default: "standard",
    },
    delivery_fee: { type: Number, min: 0 },
    total_weight_kg: { type: Number, min: 0 },
    subtotal: { type: Number, min: 0 },
    service_fee: { type: Number, min: 0 },
    order_type: {
      type: String,
      enum: ["local", "bulk", "export"],
      default: "local",
    },
    is_bulk: { type: Boolean, default: false },
    country: { type: String, uppercase: true, trim: true, default: "NG" },
    status: {
      type: String,
      enum: [
        "pending",
        "processing",
        "fulfilled",
        "failed",
        "flagged_for_review",
      ],
      default: "pending",
    },
  },
  { timestamps: true },
);

module.exports = mongoose.model("PendingOrder", pendingOrderSchema);
