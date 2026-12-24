const { Schema, model } = require("mongoose");

// One product as sold by one branch.
const PriceOptionSchema = new Schema({
  label: { type: String, required: true, trim: true },
  price: { type: Number, required: true, min: 0 },
  units: { type: Number, default: 1, min: 0.001 },
});

const ListingSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    branchId: { type: Schema.Types.ObjectId, ref: "Branch", required: true },
    price: { type: Number, required: true, min: 0 },
    price_options: { type: [PriceOptionSchema], default: [] },
    stock: { type: Number, default: 0, min: 0 },
    available: { type: Boolean, default: true },
    createdByUserId: { type: Schema.Types.ObjectId, ref: "Customer" },
  },
  { timestamps: true },
);
ListingSchema.index({ branchId: 1, productId: 1 }, { unique: true });

module.exports = model("Listing", ListingSchema);
