const { Schema, model } = require("mongoose");

const CartSchema = new Schema(
  {
    customer_id: {
      type: Schema.Types.ObjectId,
      ref: "Customer",
      required: true,
    },
    product_id: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    // (the "quatity" spelling matches your frontend and order code)
    product_quatity: { type: Number, default: 1, min: 1 },
    branchId: { type: Schema.Types.ObjectId, ref: "Branch" },
    // Price options: which size the customer picked.
    price_option_id: { type: Schema.Types.ObjectId, default: null },
    price_option_label: { type: String },
    unit_price: { type: Number },
  },
  { timestamps: true },
);

module.exports = model("Cart", CartSchema);
