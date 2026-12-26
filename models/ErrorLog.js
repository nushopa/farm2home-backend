const mongoose = require("mongoose");

const ErrorLogSchema = new mongoose.Schema(
  {
    source: {
      type: String,
      required: true,
      index: true,
      enum: [
        "nushopa-mobile",
        "merchant",
        "nushopa",
        "nushopa-admin",
        "nushopa-market-rep",
        "nushopa-logistics",
      ],
    },
    platform: {
      type: String,
      enum: ["ios", "android", "web", "unknown"],
      default: "unknown",
    },
    level: {
      type: String,
      enum: ["error", "warning", "fatal"],
      default: "error",
    },
    message: { type: String, required: true, maxlength: 2000 },
    stack: { type: String, default: null },
    route: { type: String, default: null },
    appVersion: { type: String, default: null },
    deviceId: { type: String, default: null, index: true },
    userAgent: { type: String, default: null },
    user_id: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
      index: true,
    },
    user_model: { type: String, default: null },
    metadata: { type: Object, default: {} },
    occurredAt: { type: Date, default: Date.now, index: true },
    resolved: { type: Boolean, default: false, index: true },
    resolvedAt: { type: Date, default: null },
    resolvedBy: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
  },
  { timestamps: true },
);

ErrorLogSchema.index({ source: 1, occurredAt: -1 });
ErrorLogSchema.index({ resolved: 1, occurredAt: -1 });

module.exports = mongoose.model("ErrorLog", ErrorLogSchema);
