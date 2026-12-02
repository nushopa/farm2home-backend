jest.mock("../models/Customer", () => ({ findById: jest.fn(), findOne: jest.fn(), exists: jest.fn(), updateOne: jest.fn(), findOneAndUpdate: jest.fn() }));
jest.mock("../models/Referral", () => ({ findOneAndUpdate: jest.fn(), find: jest.fn(), create: jest.fn() }));
jest.mock("../models/ReferralReward", () => ({ find: jest.fn(), create: jest.fn() }));
jest.mock("../models/Order", () => ({ exists: jest.fn() }));
jest.mock("../lib/util/deliverNotification", () => ({
  notifyAdminAction: jest.fn().mockResolvedValue(),
  notifyUser: jest.fn().mockResolvedValue(),
}));

const Customer = require("../models/Customer");
const Referral = require("../models/Referral");
const ReferralReward = require("../models/ReferralReward");
const { notifyAdminAction, notifyUser } = require("../lib/util/deliverNotification");
const { milestonesDue, recordQualifiedOrder, findReferrerByCode, attachReferral } = require("../lib/referral");

const chain = (rows) => ({ sort: () => ({ select: () => ({ lean: async () => rows }) }) });
const sel = (rows) => ({ select: () => ({ lean: async () => rows }) });
const ids = (n) => Array.from({ length: n }, (_, i) => ({ _id: `ref${i + 1}` }));

beforeEach(() => {
  jest.clearAllMocks();
  ReferralReward.find.mockReturnValue(sel([]));
  Customer.findById.mockReturnValue({ select: async () => ({ _id: "R1", first_name: "Ada", last_name: "Obi", phone_normalized: "+2348031234567" }) });
  ReferralReward.create.mockImplementation(async (d) => ({ _id: "rw1", ...d }));
});

describe("milestonesDue (default: one reward at 5)", () => {
  it.each([[0, []], [4, []], [5, [1]], [9, [1]], [10, [1]], [50, [1]]])("%i qualified -> %j", (n, expected) => {
    expect(milestonesDue(n, [])).toEqual(expected);
  });
  it("does not re-create a milestone that exists", () => {
    expect(milestonesDue(5, [1])).toEqual([]);
  });
  it("is repeatable when configured", () => {
    jest.isolateModules(() => {
      process.env.REFERRAL_REWARD_REPEATABLE = "true";
      const lib = require("../lib/referral");
      expect(lib.milestonesDue(10, [1])).toEqual([2]);
      expect(lib.milestonesDue(14, [1, 2])).toEqual([]);
      delete process.env.REFERRAL_REWARD_REPEATABLE;
    });
  });
});

describe("recordQualifiedOrder", () => {
  it("ignores customers nobody referred (or already qualified)", async () => {
    Referral.findOneAndUpdate.mockResolvedValue(null);
    expect(await recordQualifiedOrder({ customer_id: "C9", orderID: "O1" })).toBeNull();
    expect(ReferralReward.create).not.toHaveBeenCalled();
  });

  it("does NOT reward before the 5th paying referral", async () => {
    Referral.findOneAndUpdate.mockResolvedValue({ referrer_id: "R1" });
    Referral.find.mockReturnValue(chain(ids(4)));
    const out = await recordQualifiedOrder({ customer_id: "C4", orderID: "O4" });
    expect(out).toEqual([]);
    expect(ReferralReward.create).not.toHaveBeenCalled();
  });

  it("creates a pending reward on the 5th paying referral and tells admin + referrer", async () => {
    Referral.findOneAndUpdate.mockResolvedValue({ referrer_id: "R1" });
    Referral.find.mockReturnValue(chain(ids(5)));
    const out = await recordQualifiedOrder({ customer_id: "C5", orderID: "O5" });
    expect(out).toHaveLength(1);
    expect(ReferralReward.create).toHaveBeenCalledWith(
      expect.objectContaining({ referrer_id: "R1", milestone: 1, plan: "1GB", status: "pending_approval", phone: "+2348031234567" }),
    );
    expect(ReferralReward.create.mock.calls[0][0].referral_ids).toHaveLength(5);
    expect(notifyAdminAction).toHaveBeenCalled();
    expect(notifyUser).toHaveBeenCalled();
  });

  it("marks the referral qualified only from the signed_up state (idempotent)", async () => {
    Referral.findOneAndUpdate.mockResolvedValue(null);
    await recordQualifiedOrder({ customer_id: "C1", orderID: "O1" });
    expect(Referral.findOneAndUpdate.mock.calls[0][0]).toEqual({ referred_id: "C1", status: "signed_up" });
  });

  it("survives a parallel payment that already created the reward", async () => {
    Referral.findOneAndUpdate.mockResolvedValue({ referrer_id: "R1" });
    Referral.find.mockReturnValue(chain(ids(5)));
    ReferralReward.create.mockRejectedValue({ code: 11000 });
    await expect(recordQualifiedOrder({ customer_id: "C5", orderID: "O5" })).resolves.toEqual([]);
  });
});

describe("findReferrerByCode / attachReferral", () => {
  const found = (v) => Customer.findOne.mockReturnValue({ select: () => ({ lean: async () => v }) });

  it("finds by case-insensitive code", async () => {
    found({ _id: "R1", role: 2001 });
    await findReferrerByCode(" nshabc234 ");
    expect(Customer.findOne).toHaveBeenCalledWith({ referral_code: "NSHABC234" });
  });
  it("rejects unknown, wrong-role and suspended owners", async () => {
    found(null);
    expect(await findReferrerByCode("X")).toBeNull();
    found({ _id: "A", role: 5000 });
    expect(await findReferrerByCode("X")).toBeNull();
    found({ _id: "R", role: 6000, status: "suspended" });
    expect(await findReferrerByCode("X")).toBeNull();
    found({ _id: "M", role: 6000, status: "approved" });
    expect(await findReferrerByCode("X")).toMatchObject({ _id: "M" });
  });
  it("refuses self-referral and double referral", async () => {
    expect(await attachReferral({ referredId: "R1", referrer: { _id: "R1" }, code: "X" })).toBeNull();
    Referral.create.mockRejectedValue({ code: 11000 });
    Customer.updateOne.mockResolvedValue({});
    expect(await attachReferral({ referredId: "C1", referrer: { _id: "R1" }, code: "x" })).toBeNull();
  });
});
