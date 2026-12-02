const { Schema, model } = require("mongoose");
const { normalizePhone } = require("../lib/util/phone");

const CustomerSchema = new Schema(
  {
    first_name: {
      type: String,
      required: true,
      trim: true,
    },
    last_name: {
      type: String,
      required: true,
      trim: true,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    password: {
      type: String,
      default: null,
    },
    phone_number: {
      type: String,
      default: "",
    },
    // Canonical E.164 form of phone_number (see lib/util/phone.js). Unique among
    // accounts that have one, so no two people can share a phone number. Left
    // unset (not "") when there is no number, so the unique index ignores it.
    phone_normalized: {
      type: String,
      default: undefined,
    },

    // Referral programme: this person's own shareable code ...
    referral_code: {
      type: String,
      uppercase: true,
      trim: true,
      default: undefined,
    },
    // ... and who (if anyone) referred them. Set once, at signup.
    referred_by: {
      type: Schema.Types.ObjectId,
      ref: "Customer",
      default: null,
    },
    referred_by_code: {
      type: String,
      default: null,
    },
    role: {
      type: Number,
      default: 2001,
    },

    city: {
      type: String,
      trim: true,
      default: null,
    },
    address: {
      type: String,
      trim: true,
      default: null,
    },
    state: {
      type: String,
      trim: true,
      default: null,
    },
    id_type: {
      type: String,
      trim: true,
      default: null,
    },
    proof_Of_Identity: {
      type: String,
      default: null,
    },
    status: {
      type: String,
      enum: ["pending", "approved", "suspended", "rejected", null],
      default: null,
    },
    review: {
      type: Boolean,
      default: null,
    },
    auth_provider: {
      type: String,
      enum: ["email", "google"],
      default: "email",
    },
    provider_id: {
      type: String,
      default: null,
    },
    profile_picture: {
      type: String,
      default: null,
    },
    date_of_birth: {
      type: Date,
      default: null,
    },
    profile_completed: {
      type: Boolean,
      default: false,
    },
    availability: {
      type: Boolean,
      default: true, // optional, defaults to available
    },
  },
  { timestamps: true },
);

// Keep phone_normalized in step with phone_number whenever it changes.
CustomerSchema.pre("validate", function () {
  if (this.isModified("phone_number")) {
    const n = normalizePhone(this.phone_number);
    this.phone_normalized = n.ok ? n.value : undefined;
  }
});

// Only enforce uniqueness where a value exists (partial index), so accounts
// without a phone (e.g. Google sign-ups) don't collide with each other.
CustomerSchema.index(
  { phone_normalized: 1 },
  { unique: true, partialFilterExpression: { phone_normalized: { $type: "string" } } },
);
CustomerSchema.index(
  { referral_code: 1 },
  { unique: true, partialFilterExpression: { referral_code: { $type: "string" } } },
);
CustomerSchema.index({ referred_by: 1 });

module.exports = model("Customer", CustomerSchema);