const { Schema, model } = require("mongoose");

// Freight charges for one destination country. Money is in naira.
const ShippingZoneSchema = new Schema(
  {
    country: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      minlength: 2,
      maxlength: 2,
    },
    ratePerKg: { type: Number, required: true, min: 0 },
    handlingFee: { type: Number, default: 0, min: 0 },
    minKg: { type: Number, default: 10, min: 1 },
    active: { type: Boolean, default: false },
  },
  { timestamps: true },
);

module.exports = model("ShippingZone", ShippingZoneSchema);
