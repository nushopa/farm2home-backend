// lib/referral.js
const crypto = require("crypto");
const Customer = require("../models/Customer");
const Referral = require("../models/Referral");
const ReferralReward = require("../models/ReferralReward");
const { notifyAdminAction, notifyUser } = require("./util/deliverNotification");
const {
  REFERRALS_REQUIRED,
  REWARD_PLAN,
  REWARD_REPEATABLE,
  AUTO_APPROVE,
  REFERRER_ROLES,
  REWARD_STATUS,
} = require("../constant/referralRules");

// No 0/O/1/I/L so codes are easy to read out and type.
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE_PREFIX = "NSH";

const randomCode = () => {
  const bytes = crypto.randomBytes(6);
  let out = CODE_PREFIX;
  for (let i = 0; i < 6; i += 1) out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return out;
};

const cleanCode = (code) => String(code || "").trim().toUpperCase();

/** A fresh code nobody else has (the unique index is the final guard). */
async function generateUniqueCode() {
  for (let i = 0; i < 8; i += 1) {
    const code = randomCode();
    if (!(await Customer.exists({ referral_code: code }))) return code;
  }
  throw new Error("Could not generate a unique referral code");
}

/** Existing accounts get their code the first time they need it. */
async function ensureReferralCode(customerId) {
  const existing = await Customer.findById(customerId).select("referral_code");
  if (!existing) return null;
  if (existing.referral_code) return existing.referral_code;

  for (let i = 0; i < 5; i += 1) {
    const code = await generateUniqueCode();
    try {
      const updated = await Customer.findOneAndUpdate(
        { _id: customerId, referral_code: { $in: [null, undefined, ""] } },
        { $set: { referral_code: code } },
        { new: true },
      ).select("referral_code");
      if (updated?.referral_code) return updated.referral_code;
      const again = await Customer.findById(customerId).select("referral_code");
      if (again?.referral_code) return again.referral_code; // set by a parallel request
    } catch (err) {
      if (err?.code !== 11000) throw err; // code collision: try another
    }
  }
  throw new Error("Could not assign a referral code");
}

/** The person who owns this code, or null if it is unknown / not allowed to refer. */
async function findReferrerByCode(code) {
  const c = cleanCode(code);
  if (!c) return null;
  const referrer = await Customer.findOne({ referral_code: c })
    .select("_id role status first_name last_name referral_code")
    .lean();
  if (!referrer) return null;
  if (!REFERRER_ROLES.includes(referrer.role)) return null;
  if (["suspended", "rejected"].includes(referrer.status)) return null;
  return referrer;
}

/**
 * Link a new customer to whoever referred them. Safe to call twice (one
 * referral per person) and refuses self-referral.
 */
async function attachReferral({ referredId, referrer, code }) {
  if (!referrer || String(referrer._id) === String(referredId)) return null;
  try {
    await Customer.updateOne(
      { _id: referredId, referred_by: null },
      { $set: { referred_by: referrer._id, referred_by_code: cleanCode(code) } },
    );
    return await Referral.create({
      referrer_id: referrer._id,
      referred_id: referredId,
      code_used: cleanCode(code),
    });
  } catch (err) {
    if (err?.code === 11000) return null; // already referred
    throw err;
  }
}

/** Which reward milestones (1, 2, ...) are earned but not created yet. Pure. */
function milestonesDue(qualifiedCount, existingMilestones = []) {
  const earned = REWARD_REPEATABLE
    ? Math.floor(qualifiedCount / REFERRALS_REQUIRED)
    : qualifiedCount >= REFERRALS_REQUIRED
      ? 1
      : 0;
  const have = new Set(existingMilestones);
  const due = [];
  for (let m = 1; m <= earned; m += 1) if (!have.has(m)) due.push(m);
  return due;
}

const fullName = (u) => [u?.first_name, u?.last_name].filter(Boolean).join(" ") || "A customer";

/**
 * Called after an order has been PAID (payment verified) and created.
 * The referred person's FIRST paid order marks their referral as qualified;
 * when the referrer reaches the required number, a reward is created for an
 * admin to approve. Idempotent: replaying the same order changes nothing.
 */
async function recordQualifiedOrder(order, io = null) {
  if (!order?.customer_id) return null;

  const referral = await Referral.findOneAndUpdate(
    { referred_id: order.customer_id, status: "signed_up" },
    {
      $set: {
        status: "qualified",
        qualified_at: new Date(),
        qualifying_order_id: order.orderID ?? null,
      },
    },
    { new: true },
  );
  if (!referral) return null; // not a referred customer, or already qualified

  return awardIfDue(referral.referrer_id, io);
}

async function awardIfDue(referrerId, io = null) {
  const qualified = await Referral.find({ referrer_id: referrerId, status: "qualified" })
    .sort({ qualified_at: 1, _id: 1 })
    .select("_id")
    .lean();
  const existing = await ReferralReward.find({ referrer_id: referrerId }).select("milestone").lean();
  const due = milestonesDue(qualified.length, existing.map((r) => r.milestone));
  if (!due.length) return [];

  const referrer = await Customer.findById(referrerId).select(
    "first_name last_name email role phone_number phone_normalized",
  );
  const created = [];

  for (const milestone of due) {
    const slice = qualified
      .slice((milestone - 1) * REFERRALS_REQUIRED, milestone * REFERRALS_REQUIRED)
      .map((r) => r._id);

    let reward;
    try {
      reward = await ReferralReward.create({
        referrer_id: referrerId,
        milestone,
        referral_ids: slice,
        plan: REWARD_PLAN,
        phone: referrer?.phone_normalized || null,
        status: REWARD_STATUS.PENDING_APPROVAL,
      });
    } catch (err) {
      if (err?.code === 11000) continue; // a parallel payment already created it
      throw err;
    }
    created.push(reward);

    const name = fullName(referrer);
    await Promise.allSettled([
      notifyAdminAction(io, {
        category: "referral_reward",
        title: "Referral reward awaiting approval",
        message: `${name} has referred ${REFERRALS_REQUIRED} paying customers and earned ${REWARD_PLAN} data. Approve it in Referrals.`,
        metadata: { rewardId: String(reward._id), referrerId: String(referrerId) },
        channels: ["push"],
      }),
      referrer
        ? notifyUser(io, referrer, {
            category: "referral",
            title: "You earned free data! \ud83c\udf89",
            message: `${REFERRALS_REQUIRED} of your referrals have placed paid orders. Your ${REWARD_PLAN} data reward is being reviewed and will be sent to your phone number once approved.`,
            metadata: { rewardId: String(reward._id) },
            channels: ["push"],
          })
        : null,
    ]);

    if (AUTO_APPROVE) {
      // Lazy require: referralRewards needs this module's constants only.
      const { approveReward } = require("./referralRewards");
      await approveReward(reward._id, { adminId: null, auto: true, io }).catch((err) =>
        console.error("Auto-approve of referral reward failed:", err),
      );
    }
  }
  return created;
}

const firstNameAndInitial = (u) => {
  const first = u?.first_name || "Customer";
  const last = u?.last_name ? ` ${String(u.last_name).charAt(0).toUpperCase()}.` : "";
  return `${first}${last}`;
};

/** Everything the "Refer & earn" screen needs. Never exposes other people's contact details. */
async function getReferralSummary(customerId) {
  const code = await ensureReferralCode(customerId);
  const me = await Customer.findById(customerId)
    .select("phone_normalized referred_by")
    .lean();

  const [referrals, rewards, hasPaidOrder] = await Promise.all([
    Referral.find({ referrer_id: customerId })
      .sort({ createdAt: -1 })
      .populate("referred_id", "first_name last_name")
      .lean(),
    ReferralReward.find({ referrer_id: customerId }).sort({ milestone: 1 }).lean(),
    require("../models/Order").exists({ customer_id: customerId }),
  ]);

  const qualifiedCount = referrals.filter((r) => r.status === "qualified").length;
  return {
    code,
    target: REFERRALS_REQUIRED,
    reward_plan: REWARD_PLAN,
    qualified_count: qualifiedCount,
    signed_up_count: referrals.length,
    remaining: Math.max(0, REFERRALS_REQUIRED - qualifiedCount),
    phone_on_file: Boolean(me?.phone_normalized),
    // You can enter a code if nobody referred you yet and you haven't bought anything.
    can_apply_code: !me?.referred_by && !hasPaidOrder,
    referrals: referrals.map((r) => ({
      id: String(r._id),
      name: firstNameAndInitial(r.referred_id),
      status: r.status,
      joined_at: r.createdAt,
      qualified_at: r.qualified_at,
    })),
    rewards: rewards.map((r) => ({
      id: String(r._id),
      milestone: r.milestone,
      plan: r.plan,
      status: r.status,
      network: r.network,
      created_at: r.createdAt,
      credited_at: r.credited_at,
    })),
  };
}

module.exports = {
  cleanCode,
  generateUniqueCode,
  ensureReferralCode,
  findReferrerByCode,
  attachReferral,
  milestonesDue,
  recordQualifiedOrder,
  awardIfDue,
  getReferralSummary,
};
