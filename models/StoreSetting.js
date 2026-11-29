const mongoose = require("mongoose");

/**
 * Single-document collection holding the global storefront switch.
 * There is only ever one document (key: "store"); use
 * lib/util/storeStatus.js to read/write it.
 */
const StoreSettingSchema = new mongoose.Schema(
  {
    key: { type: String, default: "store", unique: true },
    // false = the market is closed and customers cannot order anything.
    is_open: { type: Boolean, default: true },
    // Optional text the admin can show customers while the market is closed.
    closed_message: { type: String, trim: true, default: "", maxlength: 300 },
    updated_by: { type: mongoose.Schema.Types.ObjectId, ref: "Customer", default: null },
  },
  { timestamps: true },
);

module.exports = mongoose.model("StoreSetting", StoreSettingSchema);
