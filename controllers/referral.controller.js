// controllers/referral.controller.js
const Customer = require("../models/Customer");
const Referral = require("../models/Referral");
const ReferralReward = require("../models/ReferralReward");
const Order = require("../models/Order");
const {
  getReferralSummary,
  findReferrerByCode,
  attachReferral,
  ensureReferralCode,
} = require("../lib/referral");
const rewards = require("../lib/referralRewards");
const { normalizePhone } = require("../lib/util/phone");
const { AUTO_APPROVE, REWARD_STATUS } = require("../constant/referralRules");

const ADMIN_ROLE = 5000;

const requireAdmin = (req, res, next) => {
  if (req.role !== ADMIN_ROLE) {
    return res.status(403).send({ message: "Admin access only" });
  }
  return next();
};

const handle = (fn) => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err instanceof rewards.RewardError) {
      return res.status(err.status).send({ message: err.message });
    }
    return next(err);
  }
};

/* ---------------- customer / market rep ---------------- */

const getMyReferrals = handle(async (req, res) => {
  const summary = await getReferralSummary(req.userId);
  res.status(200).send(summary);
});

// Enter a code after signing up (e.g. Google sign-ups). Only before buying anything.
const applyReferralCode = handle(async (req, res) => {
  const code = req.body?.code;
  if (!code) return res.status(400).send({ message: "Enter a referral code" });

  const me = await Customer.findById(req.userId).select("referred_by referral_code role");
  if (!me) return res.status(404).send({ message: "Account not found" });
  if (me.referred_by) return res.status(409).send({ message: "A referral code has already been applied to your account" });
  if (await Order.exists({ customer_id: me._id })) {
    return res.status(409).send({ message: "Referral codes can only be added before your first order" });
  }

  const referrer = await findReferrerByCode(code);
  if (!referrer) return res.status(400).send({ message: "That referral code isn't valid" });
  if (String(referrer._id) === String(me._id)) {
    return res.status(400).send({ message: "You can't use your own referral code" });
  }

  const link = await attachReferral({ referredId: me._id, referrer, code });
  if (!link) return res.status(409).send({ message: "A referral code has already been applied to your account" });
  return res.status(200).send({ message: "Referral code applied" });
});

// Add/replace the phone number the reward is sent to.
const setMyPhone = handle(async (req, res) => {
  const n = normalizePhone(req.body?.phone_number);
  if (!n.ok) return res.status(400).send({ message: "Enter a valid phone number" });

  const clash = await Customer.exists({ phone_normalized: n.value, _id: { $ne: req.userId } });
  if (clash) return res.status(409).send({ message: "That phone number is already used by another account" });

  const me = await Customer.findById(req.userId);
  if (!me) return res.status(404).send({ message: "Account not found" });
  me.phone_number = n.value;
  await me.save();
  await ensureReferralCode(me._id);
  return res.status(200).send({ message: "Phone number saved", phone_number: n.value });
});

const claimMyReward = handle(async (req, res) => {
  const reward = await ReferralReward.findOne({
    _id: req.params.id,
    referrer_id: req.userId,
  });
  if (!reward) return res.status(404).send({ message: "Referral reward not found" });
  if (reward.status !== REWARD_STATUS.PENDING_APPROVAL) {
    return res.status(409).send({ message: "This reward is no longer available to claim" });
  }
  if (reward.claimed_at) {
    return res.status(200).send({ message: "Reward already claimed", claimed_at: reward.claimed_at });
  }

  const customer = await Customer.findById(req.userId).select("phone_number phone_normalized");
  const phone = normalizePhone(customer?.phone_normalized || customer?.phone_number);
  if (!phone.ok || phone.country !== "NG") {
    return res.status(400).send({ message: "Add a valid Nigerian phone number before claiming your data reward" });
  }

  const claimed = await ReferralReward.findOneAndUpdate(
    {
      _id: reward._id,
      referrer_id: req.userId,
      status: REWARD_STATUS.PENDING_APPROVAL,
      claimed_at: null,
    },
    { $set: { claimed_at: new Date() } },
    { new: true },
  );
  if (!claimed) {
    const current = await ReferralReward.findOne({ _id: reward._id, referrer_id: req.userId });
    if (current?.claimed_at) {
      return res.status(200).send({ message: "Reward already claimed", claimed_at: current.claimed_at });
    }
    return res.status(409).send({ message: "This reward was updated. Refresh and try again." });
  }

  if (AUTO_APPROVE) {
    await rewards.approveReward(claimed._id, { auto: true }).catch((err) => {
      console.error("Auto-approve of claimed referral reward failed:", err);
    });
  }

  return res.status(200).send({
    message: AUTO_APPROVE
      ? "Reward claimed. Your data reward is being sent."
      : "Reward claimed. It is now waiting for review before your data is sent.",
    claimed_at: claimed.claimed_at,
  });
});

/* ---------------- admin ---------------- */

const mapReward = (r) => ({
  id: String(r._id),
  milestone: r.milestone,
  plan: r.plan,
  status: r.status,
  phone: r.phone,
  claimed_at: r.claimed_at,
  network: r.network,
  created_at: r.createdAt,
  approved_at: r.approved_at,
  credited_at: r.credited_at,
  rejected_reason: r.rejected_reason,
  failure_reason: r.failure_reason,
  provider: r.provider,
  provider_reference: r.provider_reference,
  admin_note: r.admin_note,
  referrer: r.referrer_id && {
    id: String(r.referrer_id._id),
    name: [r.referrer_id.first_name, r.referrer_id.last_name].filter(Boolean).join(" "),
    email: r.referrer_id.email,
    phone: r.referrer_id.phone_number || null,
    role: r.referrer_id.role === 6000 ? "Market rep" : "Customer",
    referral_code: r.referrer_id.referral_code,
  },
  referred: (r.referral_ids || []).map((ref) => ({
    id: String(ref._id),
    name: [ref.referred_id?.first_name, ref.referred_id?.last_name].filter(Boolean).join(" "),
    qualified_at: ref.qualified_at,
    order_id: ref.qualifying_order_id,
  })),
});

const listRewards = handle(async (req, res) => {
  const { status = "pending_approval", search = "" } = req.query;
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 15));

  const filter = {};
  if (status !== "all") {
    if (!Object.values(REWARD_STATUS).includes(status)) {
      return res.status(400).send({ message: "Unknown status" });
    }
    filter.status = status;
  }
  const q = String(search).trim();
  if (q) {
    const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const rx = new RegExp(escaped, "i");
    const ids = await Customer.find({
      $or: [{ first_name: rx }, { last_name: rx }, { email: rx }, { phone_number: rx }, { referral_code: rx }],
    }).select("_id").limit(200).lean();
    filter.referrer_id = { $in: ids.map((c) => c._id) };
  }

  const [items, total, grouped] = await Promise.all([
    ReferralReward.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate("referrer_id", "first_name last_name email phone_number role referral_code")
      .populate({ path: "referral_ids", select: "qualified_at qualifying_order_id referred_id", populate: { path: "referred_id", select: "first_name last_name" } })
      .lean(),
    ReferralReward.countDocuments(filter),
    ReferralReward.aggregate([{ $group: { _id: "$status", n: { $sum: 1 } } }]),
  ]);

  const counts = Object.fromEntries(grouped.map((g) => [g._id, g.n]));
  res.status(200).send({
    rewards: items.map(mapReward),
    counts,
    totalItems: total,
    currentPage: page,
    totalPages: Math.ceil(total / limit),
  });
});

const approve = handle(async (req, res) => {
  const r = await rewards.approveReward(req.params.id, {
    adminId: req.userId,
    network: req.body?.network,
    note: req.body?.note,
  });
  res.status(200).send({ message: "Reward approved", status: r?.status });
});

const reject = handle(async (req, res) => {
  const r = await rewards.rejectReward(req.params.id, { adminId: req.userId, reason: req.body?.reason });
  res.status(200).send({ message: "Reward rejected", status: r.status });
});

const markCredited = handle(async (req, res) => {
  const r = await rewards.markCredited(req.params.id, { adminId: req.userId, reference: req.body?.reference });
  res.status(200).send({ message: "Marked as credited", status: r.status });
});

const checkStatus = handle(async (req, res) => {
  const r = await rewards.checkStatus(req.params.id);
  res.status(200).send({ message: "Status refreshed", status: r?.status });
});

const retry = handle(async (req, res) => {
  const r = await rewards.retryReward(req.params.id, { adminId: req.userId, network: req.body?.network });
  res.status(200).send({ message: "Retried", status: r?.status });
});

module.exports = {
  requireAdmin,
  getMyReferrals,
  applyReferralCode,
  setMyPhone,
  claimMyReward,
  listRewards,
  approve,
  reject,
  markCredited,
  checkStatus,
  retry,
};
