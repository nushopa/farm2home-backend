const mongoose = require("mongoose");

/**
 * Single-document collection holding the mobile app's update policy.
 * Use lib/util/appUpdatePolicy.js to read/write it (key: "mobile").
 */
const AppUpdatePolicySchema = new mongoose.Schema(
  {
    key: { type: String, default: "mobile", unique: true },
    // When true, app versions below minimum_version must update before continuing.
    force_update: { type: Boolean, default: false },
    minimum_version: { type: String, trim: true, default: "" },
    message: { type: String, trim: true, default: "", maxlength: 300 },
    android_store_url: {
      type: String,
      trim: true,
      default: "",
      maxlength: 500,
    },
    ios_store_url: { type: String, trim: true, default: "", maxlength: 500 },
    updated_by: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Customer",
      default: null,
    },
  },
  { timestamps: true },
);

module.exports = mongoose.model("AppUpdatePolicy", AppUpdatePolicySchema);
