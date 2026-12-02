const { Schema, model } = require("mongoose");

// One row per referred person (referred_id is unique: you can only ever be
// referred once). It "qualifies" when that person's first order is paid.
const ReferralSchema = new Schema(
  {
    referrer_id: { type: Schema.Types.ObjectId, ref: "Customer", required: true, index: true },
    referred_id: { type: Schema.Types.ObjectId, ref: "Customer", required: true, unique: true },
    code_used: { type: String, required: true },
    status: { type: String, enum: ["signed_up", "qualified"], default: "signed_up", index: true },
    qualified_at: { type: Date, default: null },
    qualifying_order_id: { type: String, default: null },
  },
  { timestamps: true },
);

module.exports = model("Referral", ReferralSchema);
