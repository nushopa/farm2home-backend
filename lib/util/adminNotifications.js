const ADMIN_ROLE = 5000;

// Notifications that are not addressed to one person but are meant for the
// admin team (written by the signup / newsletter / support / driver flows).
const SHARED_ADMIN_CATEGORIES = [
  "newsletter",
  "support-portal",
  "account-creation",
  "driver",
  "distributor",
  "market-rep",
];

/**
 * Mongo filter for "the notifications admin <adminId> can see":
 *  - ones addressed to that admin (orders, onboarding... via notifyAdminAction)
 *  - shared admin-team ones
 * Customer/market-rep/driver notifications are never included.
 */
const adminFeedFilter = (adminId) => ({
  $or: [
    { recipient_role: ADMIN_ROLE, recipient_id: adminId },
    {
      recipient_id: null,
      customer_id: null,
      category: { $in: SHARED_ADMIN_CATEGORIES },
    },
  ],
});

// Rooms an authenticated admin socket joins (see server.js).
const ADMIN_ROOM = "admin";
const adminRoom = (adminId) => `admin_${adminId}`;

// Dedicated event so the dashboard never confuses these with the customer
// "notification" broadcasts (marketing, new product...).
const ADMIN_EVENT = "admin_notification";

/** Pushes one shared notification to every connected admin. */
function emitAdminNotification(io, notification) {
  if (!notification || typeof io?.to !== "function") return;
  io.to(ADMIN_ROOM).emit(ADMIN_EVENT, notification);
}

module.exports = {
  ADMIN_ROLE,
  SHARED_ADMIN_CATEGORIES,
  adminFeedFilter,
  ADMIN_ROOM,
  ADMIN_EVENT,
  adminRoom,
  emitAdminNotification,
};
