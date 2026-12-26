const { Router } = require("express");
const rateLimit = require("express-rate-limit");
const {
  trackErrors,
  listErrors,
  updateError,
  deleteError,
} = require("../controllers/supportError.controller");
const { authMiddleware } = require("../middleware/authMiddleware");
const requireRole = require("../middleware/requireRole");
const ROLES = require("../constant/roles");

/**
 * @swagger
 * tags:
 *   - name: App Support
 *     description: Runtime error logs reported by Nushopa apps and web portals
 */
const SupportErrorRouter = () => {
  const router = Router();
  const adminOnly = [authMiddleware, requireRole(ROLES.ADMIN)];

  const ingestLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      success: false,
      message: "Too many error reports. Please try again shortly.",
    },
  });

  /**
   * @swagger
   * /support/errors:
   *   post:
   *     summary: Record one or more runtime errors (optional auth, rate limited)
   *     tags: [App Support]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               errors:
   *                 type: array
   *                 maxItems: 20
   *                 items:
   *                   type: object
   *                   required: [source, message]
   *                   properties:
   *                     source: { type: string, enum: [nushopa-mobile, merchant, nushopa, nushopa-admin, nushopa-market-rep, nushopa-logistics] }
   *                     message: { type: string }
   *                     stack: { type: string }
   *                     level: { type: string, enum: [error, warning, fatal] }
   *                     platform: { type: string, enum: [ios, android, web, unknown] }
   *                     route: { type: string }
   *                     appVersion: { type: string }
   *                     deviceId: { type: string }
   *                     occurredAt: { type: string, format: date-time }
   *                     metadata: { type: object }
   *     responses:
   *       200: { description: "{ success, accepted, rejected }" }
   *       400: { description: Invalid error batch }
   *   get:
   *     summary: List runtime error logs with per-source summary (admin only)
   *     tags: [App Support]
   *     security: [{ bearerAuth: [] }]
   *     parameters:
   *       - in: query
   *         name: days
   *         schema: { type: integer, minimum: 1, maximum: 90, default: 7 }
   *       - in: query
   *         name: source
   *         schema: { type: string }
   *       - in: query
   *         name: level
   *         schema: { type: string, enum: [error, warning, fatal] }
   *       - in: query
   *         name: status
   *         schema: { type: string, enum: [open, resolved, all], default: open }
   *       - in: query
   *         name: q
   *         schema: { type: string }
   *       - in: query
   *         name: limit
   *         schema: { type: integer, minimum: 1, maximum: 200, default: 100 }
   *     responses:
   *       200: { description: "{ range, summary, total, entries }" }
   *       403: { description: Admin access required }
   */
  router.post("/errors", ingestLimiter, trackErrors);
  router.get("/errors", ...adminOnly, listErrors);

  /**
   * @swagger
   * /support/errors/{id}:
   *   patch:
   *     summary: Mark an error log resolved or open (admin only)
   *     tags: [App Support]
   *     security: [{ bearerAuth: [] }]
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema: { type: string }
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [resolved]
   *             properties:
   *               resolved: { type: boolean }
   *     responses:
   *       200: { description: "{ success, entry }" }
   *   delete:
   *     summary: Delete an error log (admin only)
   *     tags: [App Support]
   *     security: [{ bearerAuth: [] }]
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema: { type: string }
   *     responses:
   *       200: { description: "{ success, deletedId }" }
   */
  router.patch("/errors/:id", ...adminOnly, updateError);
  router.delete("/errors/:id", ...adminOnly, deleteError);

  return router;
};

module.exports = SupportErrorRouter;
