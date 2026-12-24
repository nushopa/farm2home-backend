const { Schema, model } = require("mongoose");

const BranchSchema = new Schema(
  {
    vendorId: {
      type: Schema.Types.ObjectId,
      ref: "Vendor",
      required: true,
      index: true,
    },
    departmentId: {
      type: Schema.Types.ObjectId,
      ref: "Department",
      required: true,
    },
    name: { type: String, required: true, trim: true },
    address: { type: String, required: true, trim: true },
    city: { type: String, trim: true },
    location: {
      type: { type: String, enum: ["Point"], default: "Point" },
      // [longitude, latitude]
      coordinates: {
        type: [Number],
        required: true,
        validate: {
          validator: (v) =>
            v.length === 2 && Math.abs(v[0]) <= 180 && Math.abs(v[1]) <= 90,
          message: "coordinates must be [longitude, latitude]",
        },
      },
    },
    deliveryRadiusKm: { type: Number, default: 7, min: 0 },
    openingHours: [
      { day: { type: Number, min: 0, max: 6 }, open: String, close: String },
    ],
    acceptingOrders: { type: Boolean, default: true },
    status: {
      type: String,
      enum: ["pending", "approved", "suspended"],
      default: "pending",
    },
  },
  { timestamps: true },
);
BranchSchema.index({ location: "2dsphere" });

module.exports = model("Branch", BranchSchema);
