const mongoose = require("mongoose");
const Notification = require("../models/Notification");
const Customer = require("../models/Customer");
const { sendPushNotification } = require("../lib/util/sendPush");
const {
  sendNotificationEmail,
  emailAllUsers,
} = require("../lib/util/deliverNotification");
const { getOptionalUser } = require("../lib/util/optionalAuth");
const { adminFeedFilter } = require("../lib/util/adminNotifications");

const MARKET_REP_ROLE = 6000;
const CUSTOMER_ROLE = 2001;

const customerNotificationFilter = (customerId) => ({
  $or: [
    {
      $and: [
        {
          $or: [
            {
              recipient_id: customerId,
              recipient_model: "Customer",
              recipient_role: CUSTOMER_ROLE,
            },
            {
              customer_id: customerId,
              recipient_role: { $in: [CUSTOMER_ROLE, null] },
            },
          ],
        },
        {
          $or: [
            {
              category: {
                $in: [
                  "order_placed",
                  "market_rep_assigned",
                  "rider_assigned",
                  "cart_reminder",
                  "checkout_reminder",
                ],
              },
            },
            { category: "onboarding", "metadata.userType": "customer" },
            {
              category: "order_status",
              "metadata.status": { $in: ["Processing", "Delivered"] },
            },
          ],
        },
      ],
    },
    {
      customer_id: null,
      recipient_id: null,
      category: { $in: ["marketing", "new_product"] },
    },
  ],
});

const verifyMarketRep = async (distributorId) => {
  const customer = await Customer.findById(distributorId);
  if (!customer || customer.role !== MARKET_REP_ROLE) return null;
  return customer;
};

const getAllNotifications = async (req, res) => {
  try {
    const notifications = await Notification.find().sort({ createdAt: -1 });
    return res.status(200).send(notifications);
  } catch (error) {
    console.error("Error fetching notifications:", error);
    return res.status(500).send({ message: "Error fetching notifications" });
  }
};

// ---------------------------------------------------------------------
// Admin dashboard feed (admin-only, see routes/notification.route.js)
// ---------------------------------------------------------------------
const MAX_ADMIN_FEED = 200;

const unreadAdminCount = (adminId) =>
  Notification.countDocuments({
    $and: [adminFeedFilter(adminId), { read_by: { $ne: adminId } }],
  });

const getAdminNotifications = async (req, res) => {
  try {
    const adminId = req.userId;
    const limit = Math.min(
      Math.max(parseInt(req.query.limit, 10) || 100, 1),
      MAX_ADMIN_FEED,
    );

    const [docs, unreadCount] = await Promise.all([
      Notification.find(adminFeedFilter(adminId))
        .sort({ createdAt: -1 })
        .limit(limit)
        .lean(),
      unreadAdminCount(adminId),
    ]);

    const notifications = docs.map(({ read_by, ...n }) => ({
      ...n,
      read: (read_by || []).some((id) => String(id) === String(adminId)),
    }));

    return res.status(200).send({ notifications, unreadCount });
  } catch (error) {
    console.error("Error fetching admin notifications:", error);
    return res.status(500).send({ message: "Error fetching notifications" });
  }
};

const markAdminNotificationRead = async (req, res) => {
  try {
    const adminId = req.userId;
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(404).send({ message: "Notification not found" });
    }

    const updated = await Notification.findOneAndUpdate(
      { $and: [{ _id: id }, adminFeedFilter(adminId)] },
      { $addToSet: { read_by: adminId } },
    );
    if (!updated) {
      return res.status(404).send({ message: "Notification not found" });
    }
    return res
      .status(200)
      .send({ success: true, unreadCount: await unreadAdminCount(adminId) });
  } catch (error) {
    console.error("Error marking admin notification read:", error);
    return res.status(500).send({ message: "Could not update the notification" });
  }
};

const markAllAdminNotificationsRead = async (req, res) => {
  try {
    const adminId = req.userId;
    await Notification.updateMany(
      { $and: [adminFeedFilter(adminId), { read_by: { $ne: adminId } }] },
      { $addToSet: { read_by: adminId } },
    );
    return res.status(200).send({ success: true, unreadCount: 0 });
  } catch (error) {
    console.error("Error marking all admin notifications read:", error);
    return res.status(500).send({ message: "Could not update notifications" });
  }
};

const getCustomerNotifications = async (req, res) => {
  const { customerId } = req.params;
  if (!customerId || String(req.userId) !== String(customerId)) {
    return res
      .status(customerId ? 403 : 400)
      .json({ success: false, message: customerId ? "Forbidden" : "Customer ID is required" });
  }
  try {
    const notifications = await Notification.find(
      customerNotificationFilter(customerId),
    ).sort({ createdAt: -1 });
    return res.status(200).json(notifications);
  } catch (error) {
    console.error("Error fetching customer notifications:", error);
    return res
      .status(500)
      .json({ success: false, message: "Error fetching notifications" });
  }
};

const getMarketRepNotifications = async (req, res) => {
  try {
    const { distributorId } = req.params;
    if (!distributorId) {
      return res.status(400).json({
        success: false,
        message: "Distributor ID is required",
      });
    }
    const notifications = await Notification.find({
      $or: [
        {
          customer_id: distributorId,
          category: {
            $in: ["order_assigned", "driver_nearby", "commission_added"],
          },
        },
        {
          recipient_id: distributorId,
          recipient_model: "Distributor",
        },
        {
          recipient_id: distributorId,
          recipient_model: "Customer",
          category: {
            $in: ["order_assigned", "driver_nearby", "commission_added"],
          },
        },
      ],
    }).sort({ createdAt: -1 });
    return res.status(200).json(notifications);
  } catch (error) {
    console.error("Error fetching market rep notifications:", error);
    return res.status(500).json({
      success: false,
      message: "Error fetching notifications",
    });
  }
};

const getDriverNotifications = async (req, res) => {
  const { driverId } = req.params;
  if (!driverId) {
    return res
      .status(400)
      .json({ success: false, message: "Driver ID is required" });
  }

  try {
    const user = await getOptionalUser(req);
    if (
      user?.userModel !== "Drivers" ||
      String(user.userId) !== String(driverId)
    ) {
      return res.status(403).json({ success: false, message: "Forbidden" });
    }

    const notifications = await Notification.find({
      recipient_id: driverId,
      recipient_model: "Drivers",
    }).sort({ createdAt: -1 });
    return res.status(200).json(notifications);
  } catch (error) {
    console.error("Error fetching driver notifications:", error);
    return res.status(500).json({
      success: false,
      message: "Error fetching notifications",
    });
  }
};

const emitMarketRepNotification = async (io, distributorId, notification) => {
  io.to(`marketrep_${distributorId}`).emit(
    "marketrep_notification",
    notification,
  );

  try {
    const distributor = await verifyMarketRep(distributorId);
    if (distributor) {
      await sendNotificationEmail(distributor, notification);
    } else {
      console.warn(`Cannot email market rep notification: ${distributorId} not found.`);
    }
  } catch (emailErr) {
    console.error("Failed to load market rep notification email recipient:", emailErr);
  }

  try {
    await sendPushNotification({
      userId: distributorId,
      title: notification?.title || "New update",
      body: notification?.message || "",
      data: {
        type: notification?.category || "marketrep",
        orderId: notification?.orderId || "",
        notificationId: notification?._id ? notification._id.toString() : "",
      },
      kind: "transactional",
    });
  } catch (pushErr) {
    console.error("Failed to send market rep push:", pushErr);
  }
};

const emitCustomerNotification = async (io, customerId, notification) => {
  io.to(`customer_${customerId}`).emit("notification", notification);
  try {
    const customer = await Customer.findById(customerId);
    if (customer) {
      await sendNotificationEmail(customer, notification);
    } else {
      console.warn(`Cannot email customer notification: ${customerId} not found.`);
    }
  } catch (emailErr) {
    console.error("Failed to load customer notification email recipient:", emailErr);
  }
};

const emitBroadcastNotification = async (io, notification) => {
  io.emit("notification", notification);
  await emailAllUsers(notification);
};

const markNotificationRead = async (req, res) => {
  const { id } = req.params;
  try {
    const notification = await Notification.findByIdAndUpdate(
      id,
      { read: true },
      { new: true },
    );

    if (!notification) {
      return res.status(404).json({
        success: false,
        message: "Notification not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Notification marked as read",
      data: notification,
    });
  } catch (error) {
    console.error("Error marking notification as read:", error);
    return res.status(500).json({
      success: false,
      message: "An error occured while updating the notification",
    });
  }
};

// NEW: bulk mark-as-read for a customer's whole notification list — covers
// the same $or shape as getCustomerNotifications (their own + public
// marketing/new_product ones) so "mark all as read" doesn't leave the
// public ones showing as unread again on next fetch.
const markAllNotificationsRead = async (req, res) => {
  const { customerId } = req.params;
  if (!customerId || String(req.userId) !== String(customerId)) {
    return res
      .status(customerId ? 403 : 400)
      .json({ success: false, message: customerId ? "Forbidden" : "Customer ID is required" });
  }
  try {
    const result = await Notification.updateMany(
      {
        ...customerNotificationFilter(customerId),
        read: false,
      },
      { $set: { read: true } },
    );

    return res.status(200).json({
      success: true,
      message: "Notifications marked as read",
      matched: result.matchedCount ?? result.n,
      modified: result.modifiedCount ?? result.nModified,
    });
  } catch (error) {
    console.error("Error marking all notifications as read:", error);
    return res.status(500).json({
      success: false,
      message: "An error occured while updating notifications",
    });
  }
};

const deleteNotification = async (req, res) => {
  const { id } = req.params;
  try {
    const notification = await Notification.findByIdAndDelete(id);

    if (!notification) {
      return res.status(404).json({
        success: false,
        message: "Notification not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Notification deleted succefully",
    });
  } catch (error) {
    console.error("Error deleting notification:", error);
    return res.status(500).json({
      success: false,
      message: "An error occured while deleting the notification",
    });
  }
};

module.exports = {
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
  emitMarketRepNotification,
  emitCustomerNotification,
  emitBroadcastNotification,
  verifyMarketRep,
  customerNotificationFilter,
};
