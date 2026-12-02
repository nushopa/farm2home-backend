const express = require("express");
const { authMiddleware } = require("../middleware/authMiddleware");
const c = require("../controllers/referral.controller");

const router = express.Router();

// Customer / market rep
router.get("/me", authMiddleware, c.getMyReferrals);
router.post("/apply", authMiddleware, c.applyReferralCode);
router.put("/phone", authMiddleware, c.setMyPhone);
router.post("/rewards/:id/claim", authMiddleware, c.claimMyReward);

// Admin (role 5000 only)
router.get("/admin/rewards", authMiddleware, c.requireAdmin, c.listRewards);
router.post("/admin/rewards/:id/approve", authMiddleware, c.requireAdmin, c.approve);
router.post("/admin/rewards/:id/reject", authMiddleware, c.requireAdmin, c.reject);
router.post("/admin/rewards/:id/mark-credited", authMiddleware, c.requireAdmin, c.markCredited);
router.post("/admin/rewards/:id/check-status", authMiddleware, c.requireAdmin, c.checkStatus);
router.post("/admin/rewards/:id/retry", authMiddleware, c.requireAdmin, c.retry);

module.exports = router;
