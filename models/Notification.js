const mongoose = require("mongoose");

const NotificationSchema = new mongoose.Schema(
  {
    customer_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Customer",
      default: null,
    },
    recipient_id: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
      index: true,
    },
    recipient_model: {
      type: String,
      enum: ["Customer", "Drivers", "Distributor", null],
      default: null,
    },
    recipient_role: {
      type: Number,
      default: null,
    },
    orderId: {
      type: String,
      ref: "Order",
    },
    full_name: {
      type: String,
      ref: "Order",
    },
    title: {
      type: String,
      required: true,
      trim: true,
    },
    message: {
      type: String,
      trim: true,
    },
    category: {
      type: String,
      trim: true,
    },
    read: {
      type: Boolean,
      default: false,
    },
    // Admin dashboard read-state. Per admin, so one admin reading a shared
    // notification (new signup, newsletter...) doesn't hide it from the others.
    read_by: [{ type: mongoose.Schema.Types.ObjectId }],
    metadata: { type: Object, default: {} },
  },
  { timestamps: true }
);

const Notification = mongoose.model("Notification", NotificationSchema);

module.exports = Notification;
