const mongoose = require("mongoose");
const ErrorLog = require("../models/ErrorLog");
const { getOptionalUser } = require("../lib/util/optionalAuth");
const {
  ERROR_SOURCES,
  SOURCE_VALUES,
  LEVEL_VALUES,
  buildErrorLog,
} = require("../lib/util/errorLogs");

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_ERRORS_PER_BATCH = 20;

function parseDays(value, fallback = 7, max = 90) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.min(Math.floor(parsed), max);
}

function parseLimit(value, fallback = 100, max = 200) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.min(Math.floor(parsed), max);
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Public/optional-auth ingestion used by every Nushopa app and web portal.
 * Best-effort client reporters post here without requiring a signed-in user.
 */
module.exports.trackErrors = async (req, res, next) => {
  try {
    let rawErrors = req.body?.errors;
    if (rawErrors === undefined && req.body && typeof req.body === "object") {
      rawErrors = [req.body];
    }
    if (!Array.isArray(rawErrors) || rawErrors.length === 0) {
      return res.status(400).json({
        success: false,
        message: "errors must be a non-empty array.",
      });
    }
    if (rawErrors.length > MAX_ERRORS_PER_BATCH) {
      return res.status(400).json({
        success: false,
        message: `A maximum of ${MAX_ERRORS_PER_BATCH} error reports can be sent at once.`,
      });
    }

    let user = null;
    try {
      user = await getOptionalUser(req);
    } catch {
      user = null;
    }

    const now = new Date();
    const userAgent = req.headers?.["user-agent"] || "";
    const docs = [];
    let rejected = 0;
    for (const raw of rawErrors) {
      const doc = buildErrorLog(raw, { user, now, userAgent });
      if (doc) docs.push(doc);
      else rejected += 1;
    }

    if (docs.length === 0) {
      return res.status(200).json({
        success: true,
        accepted: 0,
        rejected,
      });
    }

    await ErrorLog.insertMany(docs, { ordered: false });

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
 * Admin-only list with per-source counts for the App Support dashboard.
 */
module.exports.listErrors = async (req, res, next) => {
  try {
    const days = parseDays(req.query.days, 7, 90);
    const limit = parseLimit(req.query.limit, 100, 200);
    const source = SOURCE_VALUES.has(req.query.source) ? req.query.source : null;
    const level = LEVEL_VALUES.has(req.query.level) ? req.query.level : null;
    const status = ["open", "resolved", "all"].includes(req.query.status)
      ? req.query.status
      : "open";
    const query =
      typeof req.query.q === "string" ? req.query.q.trim().toLowerCase() : "";

    const now = new Date();
    const since = new Date(now.getTime() - days * DAY_MS);

    const scope = { occurredAt: { $gte: since } };
    if (source) scope.source = source;
    if (level) scope.level = level;

    const filter = { ...scope };
    if (status === "open") filter.resolved = false;
    if (status === "resolved") filter.resolved = true;
    if (query) {
      const regex = new RegExp(escapeRegex(query), "i");
      filter.$or = [
        { message: regex },
        { stack: regex },
        { route: regex },
        { deviceId: regex },
      ];
    }

    const [total, entries, bySourceRaw, openCount, resolvedCount] =
      await Promise.all([
        ErrorLog.countDocuments(filter),
        ErrorLog.find(filter).sort({ occurredAt: -1 }).limit(limit).lean(),
        ErrorLog.aggregate([
          { $match: scope },
          {
            $group: {
              _id: "$source",
              total: { $sum: 1 },
              open: { $sum: { $cond: ["$resolved", 0, 1] } },
              lastSeenAt: { $max: "$occurredAt" },
            },
          },
        ]),
        ErrorLog.countDocuments({ ...scope, resolved: false }),
        ErrorLog.countDocuments({ ...scope, resolved: true }),
      ]);

    const sourceMap = new Map((bySourceRaw || []).map((row) => [row._id, row]));
    const sources = ERROR_SOURCES.map((item) => {
      const row = sourceMap.get(item.value);
      return {
        ...item,
        total: Number(row?.total) || 0,
        open: Number(row?.open) || 0,
        lastSeenAt: row?.lastSeenAt ? new Date(row.lastSeenAt).toISOString() : null,
      };
    });

    return res.status(200).json({
      success: true,
      range: {
        days,
        since: since.toISOString(),
        until: now.toISOString(),
      },
      summary: {
        total: sources.reduce((sum, item) => sum + item.total, 0),
        open: openCount,
        resolved: resolvedCount,
        sources,
      },
      total,
      entries,
    });
  } catch (error) {
    next(error);
  }
};

module.exports.updateError = async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid error id." });
    }
    if (typeof req.body?.resolved !== "boolean") {
      return res.status(400).json({
        success: false,
        message: "resolved must be true or false.",
      });
    }

    const resolved = req.body.resolved;
    const entry = await ErrorLog.findByIdAndUpdate(
      req.params.id,
      {
        resolved,
        resolvedAt: resolved ? new Date() : null,
        resolvedBy: resolved ? req.userId || null : null,
      },
      { new: true },
    ).lean();

    if (!entry) {
      return res.status(404).json({ success: false, message: "Error log not found." });
    }

    return res.status(200).json({ success: true, entry });
  } catch (error) {
    next(error);
  }
};

module.exports.deleteError = async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid error id." });
    }
    const deleted = await ErrorLog.findByIdAndDelete(req.params.id).lean();
    if (!deleted) {
      return res.status(404).json({ success: false, message: "Error log not found." });
    }
    return res.status(200).json({ success: true, deletedId: String(req.params.id) });
  } catch (error) {
    next(error);
  }
};
