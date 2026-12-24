const { Schema, model } = require("mongoose");

const FxRateSchema = new Schema(
  {
    currency: { type: String, required: true, unique: true, uppercase: true },
    nairaPerUnit: { type: Number, required: true, min: 1 },
  },
  { timestamps: true }, // updatedAt tells you if the rate is stale
);

module.exports = model("FxRate", FxRateSchema);