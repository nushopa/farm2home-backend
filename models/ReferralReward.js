const { Schema, model } = require("mongoose");
const { REWARD_STATUS } = require("../constant/referralRules");

// The incentive a referrer earns (1GB data). Created when the Nth referred
// person pays; credited only after an admin approves it.
const ReferralRewardSchema = new Schema(
  {
    referrer_id: { type: Schema.Types.ObjectId, ref: "Customer", required: true, index: true },
    milestone: { type: Number, required: true }, // 1 = first batch of N referrals
    referral_ids: [{ type: Schema.Types.ObjectId, ref: "Referral" }],
    plan: { type: String, required: true }, // e.g. "1GB"

    // Where the data goes. Re-read from the referrer's account at approval time.
    phone: { type: String, default: null }, // canonical +234...
    network: { type: String, enum: ["mtn", "airtel", "glo", "9mobile", null], default: null },

    status: {
      type: String,
      enum: Object.values(REWARD_STATUS),
      default: REWARD_STATUS.PENDING_APPROVAL,
      index: true,
    },
    // Customers claim earned rewards before an admin can approve and send data.
    claimed_at: { type: Date, default: null },
    approved_by: { type: Schema.Types.ObjectId, ref: "Customer", default: null },
    approved_at: { type: Date, default: null },
    rejected_reason: { type: String, default: null },
    credited_at: { type: Date, default: null },

    provider: { type: String, default: null }, // "manual" | "vtpass"
    provider_request_id: { type: String, default: null },
    provider_reference: { type: String, default: null },
    failure_reason: { type: String, default: null },
    admin_note: { type: String, default: null },
  },
  { timestamps: true },
);

// A referrer can never get the same milestone twice, even under races.
ReferralRewardSchema.index({ referrer_id: 1, milestone: 1 }, { unique: true });

module.exports = model("ReferralReward", ReferralRewardSchema);
