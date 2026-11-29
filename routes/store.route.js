const { Router } = require("express");
const { getStatus, updateStatus } = require("../controllers/store.controller");
const { authMiddleware } = require("../middleware/authMiddleware");
const requireRole = require("../middleware/requireRole");
const ROLES = require("../constant/roles");

/**
 * @swagger
 * tags:
 *   - name: Store
 *     description: Global market open/closed switch
 */
const StoreRouter = (io) => {
  const router = Router();

  /**
   * @swagger
   * /store/status:
   *   get:
   *     summary: Is the market open? (public)
   *     tags: [Store]
   *     responses:
   *       200: { description: "{ is_open, message, updatedAt }" }
   *   patch:
   *     summary: Open or close the market (admin only)
   *     tags: [Store]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [is_open]
   *             properties:
   *               is_open: { type: boolean }
   *               closed_message: { type: string, maxLength: 300 }
   *     responses:
   *       200: { description: Market status updated }
   *       401: { description: Not signed in }
   *       403: { description: Admin access required }
   */
  router.get("/status", getStatus);
  router.patch(
    "/status",
    authMiddleware,
    requireRole(ROLES.ADMIN),
    (req, res, next) => updateStatus(io, req, res, next),
  );

  return router;
};

module.exports = StoreRouter;
