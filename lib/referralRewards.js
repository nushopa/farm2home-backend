// lib/referralRewards.js
// Admin-side lifecycle of a referral reward:
//
//   pending_approval --approve--> approved --(provider)--> credited
//          |                         |  \--> processing --check--> credited | failed
//          \--reject--> rejected     \--mark credited (manual)--> credited
//
// Every transition is a conditional update on the current status, so double
// clicks or two admins acting at once can never approve/credit the same reward twice.

const Customer = require("../models/Customer");
const ReferralReward = require("../models/ReferralReward");
const { normalizePhone, NETWORKS } = require("./util/phone");
const { notifyUser } = require("./util/deliverNotification");
const { REWARD_STATUS: S } = require("../constant/referralRules");
const provider = require("./dataProvider");

class RewardError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const notifyReferrer = async (io, referrerId, title, message, rewardId) => {
  try {
    const user = await Customer.findById(referrerId).select("first_name last_name role email");
    if (user) {
      await notifyUser(io, user, {
        category: "referral",
        title,
        message,
        metadata: { rewardId: String(rewardId) },
        channels: ["push"],
      });
    }
  } catch (err) {
    console.error("Referral notification failed:", err);
  }
};

/** Move an approved reward through the provider (no-op for the manual provider). */
async function sendData(reward, io) {
  const name = provider.providerName();
  if (name === "manual") {
    return ReferralReward.findByIdAndUpdate(reward._id, { provider: "manual" }, { new: true });
  }

  const requestId = reward.provider_request_id || provider.buildRequestId(reward._id);
  await ReferralReward.updateOne(
    { _id: reward._id },
    { $set: { provider: name, provider_request_id: requestId, status: S.PROCESSING, failure_reason: null } },
  );

  const normalized = normalizePhone(reward.phone);
  const result = await provider.creditVtpass({
    requestId,
    network: reward.network,
    localPhone: normalized.local,
  });
  return applyProviderResult(reward._id, result, io);
}

async function applyProviderResult(rewardId, result, io) {
  if (result.outcome === "credited") {
    const r = await ReferralReward.findOneAndUpdate(
      { _id: rewardId, status: { $in: [S.PROCESSING, S.APPROVED, S.FAILED] } },
      {
        $set: {
          status: S.CREDITED,
          credited_at: new Date(),
          provider_reference: result.reference || null,
          failure_reason: null,
        },
      },
      { new: true },
    );
    if (r) {
      await notifyReferrer(io, r.referrer_id, "Your data has arrived! \ud83c\udf89", `${r.plan} data has been sent to ${r.phone}. Thanks for spreading the word!`, r._id);
    }
    return r;
  }
  if (result.outcome === "failed") {
    return ReferralReward.findOneAndUpdate(
      { _id: rewardId, status: { $in: [S.PROCESSING, S.APPROVED] } },
      { $set: { status: S.FAILED, failure_reason: result.reason || "Provider failed" } },
      { new: true },
    );
  }
  // still processing / unknown
  return ReferralReward.findOneAndUpdate(
    { _id: rewardId, status: { $in: [S.PROCESSING, S.APPROVED] } },
    { $set: { status: S.PROCESSING, failure_reason: result.reason || null } },
    { new: true },
  );
}

/**
 * Approve a reward (admin). Re-reads the referrer's CURRENT phone number, so a
 * number added/changed after the reward was earned is the one that is credited.
 */
async function approveReward(rewardId, { adminId = null, network = null, note = null, auto = false, io = null } = {}) {
  const reward = await ReferralReward.findById(rewardId);
  if (!reward) throw new RewardError("Reward not found", 404);
  if (reward.status !== S.PENDING_APPROVAL && reward.status !== S.FAILED) {
    throw new RewardError(`This reward is already ${reward.status.replace("_", " ")}`, 409);
  }
  if (!auto && !reward.claimed_at) {
    throw new RewardError("The customer must claim this reward before it can be approved.", 409);
  }

  const referrer = await Customer.findById(reward.referrer_id).select("phone_number phone_normalized");
  const phone = normalizePhone(referrer?.phone_normalized || referrer?.phone_number);
  if (!phone.ok) throw new RewardError("This customer has no valid phone number on file, so the data can't be sent yet.");
  if (phone.country !== "NG") throw new RewardError("Data can only be sent to Nigerian numbers (+234).");

  const chosen = network ? String(network).toLowerCase() : phone.network;
  if (!chosen || !NETWORKS.includes(chosen)) {
    throw new RewardError("Couldn't detect the network from this number. Please choose one (MTN, Airtel, Glo or 9mobile).");
  }

  const approved = await ReferralReward.findOneAndUpdate(
    {
      _id: rewardId,
      status: { $in: [S.PENDING_APPROVAL, S.FAILED] },
      ...(!auto ? { claimed_at: { $ne: null } } : {}),
    },
    {
      $set: {
        status: S.APPROVED,
        phone: phone.value,
        network: chosen,
        approved_by: adminId,
        approved_at: new Date(),
        admin_note: note || (auto ? "Auto-approved" : null),
        failure_reason: null,
      },
    },
    { new: true },
  );
  if (!approved) throw new RewardError("This reward was just updated by someone else. Refresh and try again.", 409);

  return sendData(approved, io);
}

async function rejectReward(rewardId, { adminId = null, reason = null } = {}) {
  const r = await ReferralReward.findOneAndUpdate(
    { _id: rewardId, status: { $in: [S.PENDING_APPROVAL, S.APPROVED, S.FAILED] } },
    { $set: { status: S.REJECTED, rejected_reason: reason || null, approved_by: adminId } },
    { new: true },
  );
  if (!r) throw new RewardError("Only a reward that hasn't been credited can be rejected.", 409);
  return r;
}

/** For the manual provider: the admin bought the data themselves. */
async function markCredited(rewardId, { adminId = null, reference = null, io = null } = {}) {
  const r = await ReferralReward.findOneAndUpdate(
    { _id: rewardId, status: { $in: [S.APPROVED, S.PROCESSING, S.FAILED] } },
    {
      $set: {
        status: S.CREDITED,
        credited_at: new Date(),
        provider_reference: reference || null,
        provider: provider.providerName(),
        approved_by: adminId,
        failure_reason: null,
      },
    },
    { new: true },
  );
  if (!r) throw new RewardError("A reward must be approved before it can be marked as credited.", 409);
  await notifyReferrer(io, r.referrer_id, "Your data has arrived! \ud83c\udf89", `${r.plan} data has been sent to ${r.phone}. Thanks for spreading the word!`, r._id);
  return r;
}

/** Ask the provider what happened to a reward stuck in "processing". */
async function checkStatus(rewardId, { io = null } = {}) {
  const reward = await ReferralReward.findById(rewardId);
  if (!reward) throw new RewardError("Reward not found", 404);
  if (reward.status !== S.PROCESSING || !reward.provider_request_id) {
    throw new RewardError("Only a reward being processed can be re-checked.", 409);
  }
  const result = await provider.queryVtpass(reward.provider_request_id);
  return applyProviderResult(reward._id, result, io);
}

/** Retry after a clean failure. Re-approves with the same request id guard. */
async function retryReward(rewardId, { adminId = null, network = null, io = null } = {}) {
  const reward = await ReferralReward.findById(rewardId);
  if (!reward || reward.status !== S.FAILED) throw new RewardError("Only a failed reward can be retried.", 409);
  // A failed attempt may reuse the old request id only if the provider didn't take it;
  // use a fresh one so a rejected id isn't replayed.
  await ReferralReward.updateOne({ _id: rewardId }, { $set: { provider_request_id: null } });
  return approveReward(rewardId, { adminId, network: network || reward.network, io });
}

module.exports = {
  RewardError,
  approveReward,
  rejectReward,
  markCredited,
  checkStatus,
  retryReward,
};
