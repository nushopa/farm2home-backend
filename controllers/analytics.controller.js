const mongoose = require("mongoose");
const AnalyticsEvent = require("../models/AnalyticsEvent");
const Order = require("../models/Order");
const Notification = require("../models/Notification");
const { getOptionalUser } = require("../lib/util/optionalAuth");
const {
  buildAnalyticsEvent,
  CLIENT_EVENT_TYPES,
} = require("../lib/util/analytics");
const {
  loadAbandonmentReport,
  REMINDER_CATEGORIES,
} = require("../lib/util/abandonment");
const { sendPushNotification } = require("../lib/util/sendPush");

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_EVENTS_PER_BATCH = 25;
const MAX_REMINDER_RECIPIENTS = 200;
const MAX_REMINDER_TITLE = 120;
const MAX_REMINDER_BODY = 300;
const REMINDER_BATCH_SIZE = 10;

function roundMoney(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function parseDays(value, fallback = 30, max = 90) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.min(Math.floor(parsed), max);
}

function parseLimit(value, fallback = 100, max = 200) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.min(Math.floor(parsed), max);
}

function utcDateKey(date) {
  return date.toISOString().slice(0, 10);
}

function startOfUtcDay(date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function rangeSince(now, days) {
  return new Date(startOfUtcDay(now).getTime() - (days - 1) * DAY_MS);
}

function dayKeysBetween(since, now) {
  const keys = [];
  const endKey = utcDateKey(now);
  let cursor = startOfUtcDay(since);
  while (utcDateKey(cursor) <= endKey && keys.length < 400) {
    keys.push(utcDateKey(cursor));
    cursor = new Date(cursor.getTime() + DAY_MS);
  }
  return keys;
}

function defaultReminderCopy(entry) {
  const firstName = entry.firstName && entry.firstName !== "there" ? entry.firstName : null;

  if (entry.stage === "checkout") {
    return {
      title: "Finish your order",
      body: `${
        firstName ? `${firstName}, you` : "You"
      } were one step away from completing your order. Finish checkout before your items run out.`,
    };
  }

  const count =
    entry.itemCount > 0
      ? `${entry.itemCount} item${entry.itemCount === 1 ? "" : "s"}`
      : "Your items";
  return {
    title: "You left something in your cart",
    body: firstName
      ? `${firstName}, ${count} are still waiting in your cart. Complete your order before they run out.`
      : `${count} are still waiting in your cart. Complete your order before they run out.`,
  };
}

/**
 * Public (optional-auth) endpoint used by the mobile app to record first-party
 * visit/checkout events. The client only sends these when the user has enabled
 * Usage Analytics; customer identity is taken from the auth token, never body.
 */
module.exports.trackEvents = async (req, res, next) => {
  try {
    const events = req.body?.events;
    if (!Array.isArray(events) || events.length === 0) {
      return res.status(400).json({
        success: false,
        message: "events must be a non-empty array.",
      });
    }
    if (events.length > MAX_EVENTS_PER_BATCH) {
      return res.status(400).json({
        success: false,
        message: `A maximum of ${MAX_EVENTS_PER_BATCH} events can be sent at once.`,
      });
    }

    let optionalUser = null;
    try {
      optionalUser = await getOptionalUser(req);
    } catch {
      optionalUser = null;
    }
    const customerId =
      optionalUser?.userModel === "Customer" ? optionalUser.userId : null;

    const now = new Date();
    const docs = [];
    let rejected = 0;
    for (const raw of events) {
      const doc = buildAnalyticsEvent(raw, { customerId, now });
      if (doc) docs.push(doc);
      else rejected += 1;
    }

    if (docs.length === 0) {
      return res.status(200).json({
        success: true,
        accepted: 0,
        rejected,
        allowedTypes: Array.from(CLIENT_EVENT_TYPES),
      });
    }

    await AnalyticsEvent.insertMany(docs, { ordered: false });

    return res.status(200).json({
      success: true,
      accepted: docs.length,
      rejected,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Admin-only overview: visits (from consented app events), orders/revenue
 * (authoritative Order collection), abandonment snapshot, and daily series.
 */
module.exports.getAnalyticsOverview = async (req, res, next) => {
  try {
    const days = parseDays(req.query.days, 30, 90);
    const now = new Date();
    const since = rangeSince(now, days);

    const [
      visitDailyRaw,
      orderDailyRaw,
      ordersByTypeRaw,
      topScreensRaw,
      distinctCustomers,
      abandonment,
    ] = await Promise.all([
      AnalyticsEvent.aggregate([
        { $match: { type: "app_open", occurredAt: { $gte: since } } },
        {
          $group: {
            _id: {
              $dateToString: {
                format: "%Y-%m-%d",
                date: "$occurredAt",
                timezone: "UTC",
              },
            },
            visits: { $sum: 1 },
            visitors: { $addToSet: "$visitorId" },
            registered: {
              $addToSet: {
                $cond: [{ $ne: ["$customerId", null] }, "$visitorId", null],
              },
            },
          },
        },
      ]),
      Order.aggregate([
        { $match: { createdAt: { $gte: since } } },
        {
          $group: {
            _id: {
              $dateToString: {
                format: "%Y-%m-%d",
                date: "$createdAt",
                timezone: "UTC",
              },
            },
            orders: { $sum: 1 },
            revenue: { $sum: { $ifNull: ["$amount_paid", 0] } },
          },
        },
      ]),
      Order.aggregate([
        { $match: { createdAt: { $gte: since } } },
        {
          $group: {
            _id: "$order_type",
            orders: { $sum: 1 },
            revenue: { $sum: { $ifNull: ["$amount_paid", 0] } },
          },
        },
        { $sort: { orders: -1 } },
      ]),
      AnalyticsEvent.aggregate([
        {
          $match: {
            type: "screen_view",
            occurredAt: { $gte: since },
            route: { $nin: [null, ""] },
          },
        },
        { $group: { _id: "$route", views: { $sum: 1 } } },
        { $sort: { views: -1, _id: 1 } },
        { $limit: 6 },
      ]),
      AnalyticsEvent.distinct("customerId", {
        type: "app_open",
        occurredAt: { $gte: since },
        customerId: { $ne: null },
      }),
      loadAbandonmentReport({ since, now, stage: "all" }),
    ]);

    const visitDaily = new Map(
      (visitDailyRaw || []).map((bucket) => [bucket._id, bucket]),
    );
    const orderDaily = new Map(
      (orderDailyRaw || []).map((bucket) => [bucket._id, bucket]),
    );

    const uniqueVisitorIds = new Set();
    const registeredVisitorIds = new Set();
    let totalVisits = 0;
    let totalOrders = 0;
    let totalRevenue = 0;

    const daily = dayKeysBetween(since, now).map((date) => {
      const visitBucket = visitDaily.get(date);
      const orderBucket = orderDaily.get(date);

      const dayVisitors = (visitBucket?.visitors || []).filter(Boolean);
      const dayRegistered = (visitBucket?.registered || []).filter(Boolean);
      dayVisitors.forEach((id) => uniqueVisitorIds.add(id));
      dayRegistered.forEach((id) => registeredVisitorIds.add(id));

      const visits = Number(visitBucket?.visits) || 0;
      const orders = Number(orderBucket?.orders) || 0;
      const revenue = Number(orderBucket?.revenue) || 0;

      totalVisits += visits;
      totalOrders += orders;
      totalRevenue += revenue;

      return {
        date,
        visits,
        uniqueVisitors: new Set(dayVisitors).size,
        orders,
        revenue: roundMoney(revenue),
      };
    });

    const uniqueVisitors = uniqueVisitorIds.size;
    const registeredVisitors = registeredVisitorIds.size;
    const todayKey = daily[daily.length - 1]?.date;
    const ordersToday =
      daily.find((day) => day.date === todayKey)?.orders || 0;

    const ordersByType = (ordersByTypeRaw || [])
      .map((bucket) => ({
        orderType: bucket._id || "local",
        orders: Number(bucket.orders) || 0,
        revenue: roundMoney(bucket.revenue || 0),
      }))
      .sort((a, b) => b.orders - a.orders);

    const topScreens = (topScreensRaw || []).map((bucket) => ({
      route: bucket._id,
      views: Number(bucket.views) || 0,
    }));

    const totalCustomersVisited =
      (distinctCustomers || []).filter(Boolean).length;

    return res.status(200).json({
      success: true,
      range: {
        days,
        since: since.toISOString(),
        until: now.toISOString(),
      },
      visits: {
        totalVisits,
        uniqueVisitors,
        registeredVisitors,
        anonymousVisitors: Math.max(uniqueVisitors - registeredVisitors, 0),
        knownCustomers: totalCustomersVisited,
        trackingNote:
          "Visit counts include only devices that enabled Usage Analytics in the app.",
      },
      orders: {
        totalOrders,
        totalRevenue: roundMoney(totalRevenue),
        ordersToday,
        averageOrderValue:
          totalOrders > 0 ? roundMoney(totalRevenue / totalOrders) : 0,
        byType: ordersByType,
      },
      abandonment: abandonment.summary,
      daily,
      topScreens,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Admin-only list of customers with items in their cart or an unfinished
 * checkout, with push reachability and previous reminder history.
 */
module.exports.getAbandonmentList = async (req, res, next) => {
  try {
    const days = parseDays(req.query.days, 30, 180);
    const stage = ["all", "cart", "checkout"].includes(req.query.stage)
      ? req.query.stage
      : "all";
    const limit = parseLimit(req.query.limit, 100, 200);
    const query =
      typeof req.query.q === "string" ? req.query.q.trim().toLowerCase() : "";

    const now = new Date();
    const since = rangeSince(now, days);
    const report = await loadAbandonmentReport({ since, now, stage });

    let entries = report.entries;
    if (query) {
      entries = entries.filter((entry) =>
        [entry.name, entry.email, entry.phone, entry.customerId]
          .filter(Boolean)
          .some((value) => String(value).toLowerCase().includes(query)),
      );
    }

    return res.status(200).json({
      success: true,
      range: {
        days,
        since: since.toISOString(),
        until: now.toISOString(),
      },
      stage,
      summary: report.summary,
      total: entries.length,
      entries: entries.slice(0, limit),
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Admin-only: send in-app + push reminders to selected abandoned-cart /
 * unfinished-checkout customers. Push uses kind "marketing" so Promo
 * Notifications opt-outs are respected; in-app notification is always saved.
 */
module.exports.sendAbandonmentReminders = (io) => async (req, res, next) => {
  try {
    const rawIds = req.body?.customerIds;
    if (!Array.isArray(rawIds) || rawIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Select at least one customer to remind.",
      });
    }

    const customerIds = Array.from(new Set(rawIds.map((id) => String(id))));
    if (customerIds.length > MAX_REMINDER_RECIPIENTS) {
      return res.status(400).json({
        success: false,
        message: `You can remind at most ${MAX_REMINDER_RECIPIENTS} customers at once.`,
      });
    }
    if (customerIds.some((id) => !mongoose.isValidObjectId(id))) {
      return res.status(400).json({
        success: false,
        message: "One or more customer ids are invalid.",
      });
    }

    const customTitle =
      typeof req.body?.title === "string" ? req.body.title.trim() : "";
    const customBody =
      typeof req.body?.body === "string" ? req.body.body.trim() : "";
    if (customTitle.length > MAX_REMINDER_TITLE) {
      return res.status(400).json({
        success: false,
        message: `Title must be ${MAX_REMINDER_TITLE} characters or fewer.`,
      });
    }
    if (customBody.length > MAX_REMINDER_BODY) {
      return res.status(400).json({
        success: false,
        message: `Message must be ${MAX_REMINDER_BODY} characters or fewer.`,
      });
    }

    const days = parseDays(req.body?.days ?? req.query?.days, 30, 180);
    const now = new Date();
    const since = rangeSince(now, days);
    const report = await loadAbandonmentReport({ since, now, stage: "all" });
    const entriesById = new Map(
      report.entries.map((entry) => [String(entry.customerId), entry]),
    );

    const remindCustomer = async (customerId) => {
      const entry = entriesById.get(customerId);
      if (!entry) {
        return {
          customerId,
          status: "skipped",
          reason: "not_abandoned",
        };
      }

      const defaults = defaultReminderCopy(entry);
      const title = customTitle || defaults.title;
      const message = customBody || defaults.body;
      const isCheckout = entry.stage === "checkout";
      const category = isCheckout ? "checkout_reminder" : "cart_reminder";
      const route = isCheckout ? "/Checkout" : "/cart";

      let notification;
      try {
        notification = await Notification.create({
          customer_id: customerId,
          recipient_id: customerId,
          recipient_model: "Customer",
          recipient_role: 2001,
          full_name: entry.name,
          title,
          message,
          category,
          metadata: {
            route,
            reminderStage: entry.stage,
            audience: "abandonment",
            pendingOrderId: entry.pendingOrderId,
            cartItemCount: entry.cartItemCount,
            cartValue: entry.cartValue,
          },
        });
      } catch (error) {
        console.error(
          `Failed to create abandonment reminder for ${customerId}:`,
          error,
        );
        return {
          customerId,
          name: entry.name,
          status: "failed",
          reason: "notification_failed",
        };
      }

      if (io && typeof io.to === "function" && notification) {
        try {
          io.to(`customer_${customerId}`).emit("notification", notification);
        } catch (error) {
          console.error(
            `Failed to emit abandonment reminder to ${customerId}:`,
            error,
          );
        }
      }

      let tickets = [];
      try {
        tickets = await sendPushNotification({
          userId: customerId,
          userModel: "Customer",
          title,
          body: message,
          kind: "marketing",
          data: {
            type: category,
            notificationId: String(notification?._id || ""),
            route,
            reminderStage: entry.stage,
          },
        });
      } catch (error) {
        console.error(
          `Failed to send abandonment push to ${customerId}:`,
          error,
        );
      }

      const okTickets = Array.isArray(tickets)
        ? tickets.filter((ticket) => ticket?.status === "ok").length
        : 0;

      return {
        customerId,
        name: entry.name,
        stage: entry.stage,
        status: "sent",
        category,
        notificationId: String(notification?._id || ""),
        inApp: true,
        pushSent: okTickets > 0,
        pushTickets: okTickets,
        pushReachable: entry.pushReachable,
        pushStatus: entry.pushStatus,
        route,
      };
    };

    const results = [];
    for (let i = 0; i < customerIds.length; i += REMINDER_BATCH_SIZE) {
      const batch = customerIds.slice(i, i + REMINDER_BATCH_SIZE);
      const batchResults = await Promise.all(batch.map(remindCustomer));
      results.push(...batchResults);
    }

    const notified = results.filter((result) => result.status === "sent").length;
    const pushDelivered = results.filter((result) => result.pushSent).length;
    const skipped = results.filter((result) => result.status === "skipped").length;
    const failed = results.filter((result) => result.status === "failed").length;

    return res.status(200).json({
      success: true,
      notified,
      pushDelivered,
      skipped,
      failed,
      results,
    });
  } catch (error) {
    next(error);
  }
};

module.exports.defaultReminderCopy = defaultReminderCopy;
module.exports.REMINDER_CATEGORIES = REMINDER_CATEGORIES;
