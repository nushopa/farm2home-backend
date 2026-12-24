const { Schema, model } = require("mongoose");

const ExportQuoteSchema = new Schema(
  {
    customer_id: {
      type: Schema.Types.ObjectId,
      ref: "Customer",
      required: true,
      index: true,
    },
    country: { type: String, required: true, uppercase: true },
    lines: [
      {
        product_id: {
          type: Schema.Types.ObjectId,
          ref: "Product",
          required: true,
        },
        product_name: String,
        product_quatity: { type: Number, required: true, min: 1 }, // kilograms
        unit_price: { type: Number, required: true, min: 0 }, // naira per kg
      },
    ],
    totalKg: { type: Number, required: true },
    totalNaira: { type: Number, required: true },
    charge: {
      currency: { type: String, enum: ["USD"], required: true },
      amountMinor: { type: Number, required: true }, // cents
      nairaPerUnit: { type: Number, required: true },
    },
    // MongoDB deletes expired quotes, but always check the time yourself too.
    expiresAt: { type: Date, required: true, expires: 0 },
  },
  { timestamps: true },
);

module.exports = model("ExportQuote", ExportQuoteSchema);
