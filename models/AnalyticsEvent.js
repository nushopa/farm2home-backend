const mongoose = require("mongoose");

const AnalyticsEventSchema = new mongoose.Schema(
  {
    type: { type: String, required: true, index: true },
    visitorId: { type: String, default: null, index: true },
    sessionId: { type: String, default: null },
    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Customer",
      default: null,
      index: true,
    },
    platform: {
      type: String,
      enum: ["ios", "android", "web", "unknown"],
      default: "unknown",
    },
    appVersion: { type: String, default: null },
    route: { type: String, default: null },
    metadata: { type: Object, default: {} },
    occurredAt: { type: Date, default: Date.now, index: true },
  },
  { timestamps: true },
);

AnalyticsEventSchema.index({ type: 1, occurredAt: -1 });
AnalyticsEventSchema.index({ visitorId: 1, occurredAt: -1 });
AnalyticsEventSchema.index({ customerId: 1, occurredAt: -1 });

module.exports = mongoose.model("AnalyticsEvent", AnalyticsEventSchema);
