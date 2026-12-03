const { Router } = require("express");
const { authMiddleware } = require("../middleware/authMiddleware");
const requireRole = require("../middleware/requireRole");
const ROLES = require("../constant/roles");
const {
  getAdminNotifications,
  markAdminNotificationRead,
  markAllAdminNotificationsRead,
  getAllNotifications,
  getCustomerNotifications,
  getMarketRepNotifications,
  getDriverNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  deleteNotification,
} = require("../controllers/notification.controller");

/**
 * @swagger
 * tags:
 *   - name: Notifications
 *     description: In-app notifications (general, customer, and market-rep specific)
 */

const NotificationRouter = () => {
  const router = Router();
  const adminOnly = [authMiddleware, requireRole(ROLES.ADMIN)];

  /**
   * @swagger
   * /notification/:
   *   get:
   *     summary: Get all notifications (admin/staff)
   *     tags: [Notifications]
   */
  router.get("/", ...adminOnly, getAllNotifications);

  /**
   * @swagger
   * /notification/admin:
   *   get:
   *     summary: Admin dashboard feed with per-admin read state (admin only)
   *     tags: [Notifications]
   *     responses:
   *       200: { description: "{ notifications: [...], unreadCount }" }
   * /notification/admin/read-all:
   *   patch:
   *     summary: Mark every admin notification read for the signed-in admin
   *     tags: [Notifications]
   *     responses:
   *       200: { description: "{ success, unreadCount: 0 }" }
   * /notification/admin/{id}/read:
   *   patch:
   *     summary: Mark one admin notification read for the signed-in admin
   *     tags: [Notifications]
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema: { type: string }
   *     responses:
   *       200: { description: "{ success, unreadCount }" }
   *       404: { description: Notification not found }
   */
  router.get("/admin", ...adminOnly, getAdminNotifications);
  router.patch("/admin/read-all", ...adminOnly, markAllAdminNotificationsRead);
  router.patch("/admin/:id/read", ...adminOnly, markAdminNotificationRead);

  /**
   * @swagger
   * /notification/customer/{customerId}:
   *   get:
   *     summary: Get a customer's notification history (orders, status, marketing, new products)
   *     tags: [Notifications]
   *     parameters:
   *       - in: path
   *         name: customerId
   *         required: true
   *         schema: { type: string }
   *     responses:
   *       200: { description: Notifications for this customer }
   *       400: { description: Customer ID is required }
   */
  const customerOnly = [authMiddleware, requireRole(ROLES.CUSTOMER)];
  router.get("/customer/:customerId", ...customerOnly, getCustomerNotifications);

  /**
   * @swagger
   * /notification/customer/{customerId}/read-all:
   *   patch:
   *     summary: Mark all of a customer's notifications as read (their own plus public marketing/new_product ones)
   *     tags: [Notifications]
   *     parameters:
   *       - in: path
   *         name: customerId
   *         required: true
   *         schema: { type: string }
   *     responses:
   *       200: { description: Notifications marked as read }
   *       400: { description: Customer ID is required }
   */
  router.patch("/customer/:customerId/read-all", ...customerOnly, markAllNotificationsRead);

  /**
   * @swagger
   * /notification/marketrep/{distributorId}:
   *   get:
   *     summary: Get notifications for a specific market rep
   *     tags: [Notifications]
   *     parameters:
   *       - in: path
   *         name: distributorId
   *         required: true
   *         schema: { type: string }
   *     responses:
   *       200: { description: Notifications for this market rep }
   *       400: { description: Distributor ID is required }
   */
  router.get("/marketrep/:distributorId", getMarketRepNotifications);

  /**
   * @swagger
   * /notification/driver/{driverId}:
   *   get:
   *     summary: Get the authenticated driver's notification history
   *     tags: [Notifications]
   *     parameters:
   *       - in: path
   *         name: driverId
   *         required: true
   *         schema: { type: string }
   *     responses:
   *       200: { description: Notifications for this driver }
   *       403: { description: The authenticated user is not this driver }
   */
  router.get("/driver/:driverId", getDriverNotifications);

  /**
   * @swagger
   * /notification/{id}/read:
   *   patch:
   *     summary: Mark a single notification as read
   *     tags: [Notifications]
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema: { type: string }
   *     responses:
   *       200: { description: Notification marked as read }
   *       404: { description: Notification not found }
   */
  router.patch("/:id/read", markNotificationRead);

  /**
   * @swagger
   * /notification/{id}:
   *   delete:
   *     summary: Delete a notification
   *     tags: [Notifications]
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema: { type: string }
   *     responses:
   *       200: { description: Notification deleted successfully }
   *       404: { description: Notification not found }
   */
  router.delete("/:id", deleteNotification);

  return router;
};

module.exports = NotificationRouter;
