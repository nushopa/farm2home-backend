jest.mock("../models/ErrorLog", () => ({
  insertMany: jest.fn(),
  countDocuments: jest.fn(),
  find: jest.fn(),
  aggregate: jest.fn(),
  findByIdAndUpdate: jest.fn(),
  findByIdAndDelete: jest.fn(),
}));
jest.mock("../lib/util/optionalAuth", () => ({ getOptionalUser: jest.fn() }));

const ErrorLog = require("../models/ErrorLog");
const { getOptionalUser } = require("../lib/util/optionalAuth");
const { buildErrorLog, ERROR_SOURCES } = require("../lib/util/errorLogs");
const {
  trackErrors,
  listErrors,
  updateError,
  deleteError,
} = require("../controllers/supportError.controller");

const createRes = () => {
  const res = { status: jest.fn(), json: jest.fn(), send: jest.fn() };
  res.status.mockReturnValue(res);
  return res;
};

const ID = "64a000000000000000000010";
const ADMIN_ID = "64a000000000000000000099";

const chain = (value) => {
  const query = {
    sort: jest.fn(() => query),
    limit: jest.fn(() => query),
    lean: jest.fn(() => Promise.resolve(value)),
  };
  return query;
};

beforeEach(() => {
  jest.clearAllMocks();
  getOptionalUser.mockResolvedValue(null);
});

describe("error log normalization", () => {
  it("accepts known sources, sanitizes metadata, and clamps timestamps", () => {
    const now = new Date("2026-12-26T12:00:00.000Z");
    const doc = buildErrorLog(
      {
        source: "nushopa-mobile",
        message: "TypeError: undefined is not an object",
        stack: "at Screen (App.tsx:10)",
        level: "fatal",
        platform: "ios",
        route: "/Checkout",
        appVersion: "1.0.0",
        occurredAt: "2020-01-01T00:00:00.000Z",
        metadata: { kind: "global", "bad key": "x", nested: { no: true }, long: "x".repeat(250) },
      },
      { now, user: { userId: ID, userModel: "Customer" }, userAgent: "test-agent" },
    );

    expect(doc).toMatchObject({
      source: "nushopa-mobile",
      platform: "ios",
      level: "fatal",
      message: "TypeError: undefined is not an object",
      stack: "at Screen (App.tsx:10)",
      route: "/Checkout",
      appVersion: "1.0.0",
      user_id: expect.anything(),
      user_model: "Customer",
      userAgent: "test-agent",
    });
    expect(doc.user_id.toString()).toBe(ID);
    expect(doc.occurredAt.toISOString()).toBe("2026-12-19T12:00:00.000Z");
    expect(doc.metadata.kind).toBe("global");
    expect(doc.metadata["bad key"]).toBeUndefined();
    expect(doc.metadata.nested).toBeUndefined();
    expect(doc.metadata.long).toHaveLength(200);
  });

  it("rejects unknown sources and missing messages, defaults web platforms", () => {
    expect(buildErrorLog({ source: "unknown-app", message: "boom" })).toBeNull();
    expect(buildErrorLog({ source: "nushopa", message: "  " })).toBeNull();
    expect(buildErrorLog({ source: "nushopa", message: "boom" }).platform).toBe("web");
    expect(ERROR_SOURCES.map((s) => s.value)).toContain("nushopa-logistics");
  });
});

describe("trackErrors", () => {
  it("stores valid reports and ignores client-forged sources", async () => {
    ErrorLog.insertMany.mockResolvedValue({});
    const req = {
      body: {
        errors: [
          { source: "merchant", message: "Network failed", metadata: { kind: "api" } },
          { source: "bad-source", message: "nope" },
        ],
      },
      headers: { "user-agent": "jest" },
    };
    const res = createRes();
    const next = jest.fn();

    await trackErrors(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({ success: true, accepted: 1, rejected: 1 });
    expect(ErrorLog.insertMany).toHaveBeenCalledWith(
      [expect.objectContaining({ source: "merchant", message: "Network failed" })],
      { ordered: false },
    );
  });

  it("rejects empty and oversized batches", async () => {
    const res = createRes();
    await trackErrors({ body: { errors: [] }, headers: {} }, res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(400);

    const res2 = createRes();
    await trackErrors(
      { body: { errors: new Array(21).fill({ source: "nushopa", message: "x" }) }, headers: {} },
      res2,
      jest.fn(),
    );
    expect(res2.status).toHaveBeenCalledWith(400);
  });
});

describe("listErrors", () => {
  it("filters by source/status/search and returns per-source summary", async () => {
    ErrorLog.countDocuments.mockResolvedValueOnce(2).mockResolvedValueOnce(4).mockResolvedValueOnce(1);
    ErrorLog.find.mockReturnValue(chain([{ _id: ID, source: "nushopa", message: "boom" }]));
    ErrorLog.aggregate.mockResolvedValue([
      { _id: "nushopa", total: 3, open: 2, lastSeenAt: "2026-12-26T10:00:00.000Z" },
      { _id: "nushopa-mobile", total: 1, open: 1, lastSeenAt: "2026-12-25T10:00:00.000Z" },
    ]);

    const req = {
      query: { days: "7", source: "nushopa", status: "open", q: "boom", limit: "50" },
    };
    const res = createRes();
    await listErrors(req, res, jest.fn());

    expect(res.status).toHaveBeenCalledWith(200);
    const payload = res.json.mock.calls[0][0];
    expect(payload.total).toBe(2);
    expect(payload.entries).toHaveLength(1);
    expect(payload.summary.open).toBe(4);
    expect(payload.summary.resolved).toBe(1);
    expect(payload.summary.sources.find((s) => s.value === "nushopa")).toMatchObject({
      total: 3,
      open: 2,
    });
    expect(ErrorLog.find).toHaveBeenCalledWith(
      expect.objectContaining({ source: "nushopa", resolved: false }),
    );
  });
});

describe("updateError / deleteError", () => {
  it("marks an error resolved and validates ids", async () => {
    ErrorLog.findByIdAndUpdate.mockReturnValue({
      lean: jest.fn().mockResolvedValue({ _id: ID, resolved: true }),
    });
    const res = createRes();
    await updateError(
      { params: { id: ID }, body: { resolved: true }, userId: ADMIN_ID },
      res,
      jest.fn(),
    );
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({
      success: true,
      entry: { _id: ID, resolved: true },
    });

    const badRes = createRes();
    await updateError({ params: { id: "nope" }, body: { resolved: true } }, badRes, jest.fn());
    expect(badRes.status).toHaveBeenCalledWith(400);
  });

  it("deletes an error log or returns 404", async () => {
    ErrorLog.findByIdAndDelete.mockReturnValue({
      lean: jest.fn().mockResolvedValue({ _id: ID }),
    });
    const res = createRes();
    await deleteError({ params: { id: ID } }, res, jest.fn());
    expect(res.json).toHaveBeenCalledWith({ success: true, deletedId: ID });

    ErrorLog.findByIdAndDelete.mockReturnValue({
      lean: jest.fn().mockResolvedValue(null),
    });
    const missing = createRes();
    await deleteError({ params: { id: ID } }, missing, jest.fn());
    expect(missing.status).toHaveBeenCalledWith(404);
  });
});
