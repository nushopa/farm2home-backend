// constant/referralRules.js
// Referral programme rules. Everything has a safe default; override via env.

// A referrer earns the reward once this many DISTINCT people they referred
// have each placed an order and paid for it successfully.
const REFERRALS_REQUIRED = Number(process.env.REFERRALS_REQUIRED) > 0
  ? Number(process.env.REFERRALS_REQUIRED)
  : 5;

// Label shown to customers / admins and sent as the data bundle to buy.
const REWARD_PLAN = process.env.REFERRAL_REWARD_PLAN || "1GB";

// false (default): one reward per referrer, ever.
// true: one reward for every additional REFERRALS_REQUIRED qualified referrals.
const REWARD_REPEATABLE = process.env.REFERRAL_REWARD_REPEATABLE === "true";

// false (default): an admin must approve every reward before data is credited.
const AUTO_APPROVE = process.env.REFERRAL_AUTO_APPROVE === "true";

// Roles that can own a referral code: customers and market reps.
const REFERRER_ROLES = [2001, 6000];

const REWARD_STATUS = {
  PENDING_APPROVAL: "pending_approval",
  APPROVED: "approved", // approved, waiting for the data to be sent
  PROCESSING: "processing", // sent to the provider, result not confirmed yet
  CREDITED: "credited",
  FAILED: "failed",
  REJECTED: "rejected",
};

module.exports = {
  REFERRALS_REQUIRED,
  REWARD_PLAN,
  REWARD_REPEATABLE,
  AUTO_APPROVE,
  REFERRER_ROLES,
  REWARD_STATUS,
};
