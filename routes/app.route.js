const { Router } = require("express");
const {
  getUpdatePolicy,
  updateUpdatePolicy,
} = require("../controllers/app.controller");
const { authMiddleware } = require("../middleware/authMiddleware");
const requireRole = require("../middleware/requireRole");
const ROLES = require("../constant/roles");

/**
 * @swagger
 * tags:
 *   - name: App
 *     description: Mobile app update policy
 */
const AppRouter = () => {
  const router = Router();

  /**
   * @swagger
   * /app/update-policy:
   *   get:
   *     summary: Check the mobile app update policy (public)
   *     tags: [App]
   *     parameters:
   *       - in: query
   *         name: platform
   *         schema: { type: string, enum: [android, ios] }
   *       - in: query
   *         name: version
   *         schema: { type: string, example: "1.0.0" }
   *     responses:
   *       200: { description: "{ force_update, minimum_version, update_required, message, store_url }" }
   *   patch:
   *     summary: Update the mobile force-update policy (admin only)
   *     tags: [App]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [force_update]
   *             properties:
   *               force_update: { type: boolean }
   *               minimum_version: { type: string, example: "1.1.0" }
   *               message: { type: string, maxLength: 300 }
   *               android_store_url: { type: string }
   *               ios_store_url: { type: string }
   *     responses:
   *       200: { description: Update policy saved }
   *       400: { description: Invalid policy values }
   *       401: { description: Not signed in }
   *       403: { description: Admin access required }
   */
  router.get("/update-policy", getUpdatePolicy);
  router.patch(
    "/update-policy",
    authMiddleware,
    requireRole(ROLES.ADMIN),
    updateUpdatePolicy,
  );

  return router;
};

module.exports = AppRouter;
