const { Router } = require("express");
const rateLimit = require("express-rate-limit");
const {
  trackEvents,
  getAnalyticsOverview,
  getAbandonmentList,
  sendAbandonmentReminders,
} = require("../controllers/analytics.controller");
const { authMiddleware } = require("../middleware/authMiddleware");
const requireRole = require("../middleware/requireRole");
const ROLES = require("../constant/roles");

/**
 * @swagger
 * tags:
 *   - name: Analytics
 *     description: First-party app analytics, cart abandonment, and reminder pushes
 */
const AnalyticsRouter = (io) => {
  const router = Router();
  const adminOnly = [authMiddleware, requireRole(ROLES.ADMIN)];

  const eventsLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      success: false,
      message: "Too many analytics events. Please try again shortly.",
    },
  });

  /**
   * @swagger
   * /analytics/events:
   *   post:
   *     summary: Record app visit / checkout analytics events (consent-gated client, optional auth)
   *     tags: [Analytics]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [events]
   *             properties:
   *               events:
   *                 type: array
   *                 maxItems: 25
   *                 items:
   *                   type: object
   *                   required: [type, visitorId]
   *                   properties:
   *                     type: { type: string, enum: [app_open, screen_view, checkout_started, checkout_abandoned] }
   *                     visitorId: { type: string }
   *                     sessionId: { type: string }
   *                     platform: { type: string, enum: [ios, android, web] }
   *                     appVersion: { type: string }
   *                     route: { type: string }
   *                     occurredAt: { type: string, format: date-time }
   *                     metadata: { type: object }
   *     responses:
   *       200: { description: "{ success, accepted, rejected }" }
   *       400: { description: Invalid event batch }
   */
  router.post("/events", eventsLimiter, trackEvents);

  /**
   * @swagger
   * /analytics/overview:
   *   get:
   *     summary: App visits, orders, and abandonment overview (admin only)
   *     tags: [Analytics]
   *     security: [{ bearerAuth: [] }]
   *     parameters:
   *       - in: query
   *         name: days
   *         schema: { type: integer, minimum: 1, maximum: 90, default: 30 }
   *     responses:
   *       200: { description: "{ range, visits, orders, abandonment, daily, topScreens }" }
   *       403: { description: Admin access required }
   */
  router.get("/overview", ...adminOnly, getAnalyticsOverview);

  /**
   * @swagger
   * /analytics/abandonment:
   *   get:
   *     summary: Customers with items in cart or unfinished checkout (admin only)
   *     tags: [Analytics]
   *     security: [{ bearerAuth: [] }]
   *     parameters:
   *       - in: query
   *         name: days
   *         schema: { type: integer, minimum: 1, maximum: 180, default: 30 }
   *       - in: query
   *         name: stage
   *         schema: { type: string, enum: [all, cart, checkout], default: all }
   *       - in: query
   *         name: q
   *         schema: { type: string }
   *       - in: query
   *         name: limit
   *         schema: { type: integer, minimum: 1, maximum: 200, default: 100 }
   *     responses:
   *       200: { description: "{ range, stage, summary, total, entries }" }
   *       403: { description: Admin access required }
   */
  router.get("/abandonment", ...adminOnly, getAbandonmentList);

  /**
   * @swagger
   * /analytics/reminders:
   *   post:
   *     summary: Send in-app + push reminders to selected abandoned-cart customers (admin only)
   *     tags: [Analytics]
   *     security: [{ bearerAuth: [] }]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [customerIds]
   *             properties:
   *               customerIds:
   *                 type: array
   *                 maxItems: 200
   *                 items: { type: string }
   *               title: { type: string, maxLength: 120 }
   *               body: { type: string, maxLength: 300 }
   *               days: { type: integer, minimum: 1, maximum: 180 }
   *     responses:
   *       200: { description: "{ success, notified, pushDelivered, skipped, failed, results }" }
   *       400: { description: Invalid recipients or message }
   *       403: { description: Admin access required }
   */
  router.post("/reminders", ...adminOnly, sendAbandonmentReminders(io));

  return router;
};

module.exports = AnalyticsRouter;
