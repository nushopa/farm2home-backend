jest.mock("../models/Customer", () => ({ findById: jest.fn() }));
jest.mock("../models/ReferralReward", () => ({ findById: jest.fn(), findOneAndUpdate: jest.fn(), findByIdAndUpdate: jest.fn(), updateOne: jest.fn() }));
jest.mock("../lib/util/deliverNotification", () => ({ notifyUser: jest.fn().mockResolvedValue(), notifyAdminAction: jest.fn() }));
jest.mock("../lib/dataProvider", () => ({
  providerName: jest.fn(() => "manual"),
  buildRequestId: jest.fn(() => "202601011200rw1"),
  creditVtpass: jest.fn(),
  queryVtpass: jest.fn(),
}));

const Customer = require("../models/Customer");
const ReferralReward = require("../models/ReferralReward");
const provider = require("../lib/dataProvider");
const { notifyUser } = require("../lib/util/deliverNotification");
const { approveReward, rejectReward, markCredited, checkStatus } = require("../lib/referralRewards");
const { interpretVtpass, lagosStamp } = jest.requireActual("../lib/dataProvider");

const rewardDoc = (extra = {}) => ({ _id: "rw1", referrer_id: "R1", status: "pending_approval", plan: "1GB", claimed_at: new Date("2026-01-01T00:00:00.000Z"), ...extra });
const referrer = (phone) => ({ select: async () => ({ phone_number: phone, phone_normalized: phone }) });

beforeEach(() => {
  jest.clearAllMocks();
  provider.providerName.mockReturnValue("manual");
  Customer.findById.mockReturnValue({ select: async () => ({ first_name: "Ada", phone_normalized: "+2348031234567", phone_number: "+2348031234567" }) });
  ReferralReward.findById.mockResolvedValue(rewardDoc());
  ReferralReward.findOneAndUpdate.mockImplementation(async (_f, u) => ({ ...rewardDoc(), ...u.$set }));
  ReferralReward.findByIdAndUpdate.mockImplementation(async (_id, u) => ({ ...rewardDoc(), ...u }));
});

describe("approveReward", () => {
  it("requires the customer to claim before admin approval", async () => {
    ReferralReward.findById.mockResolvedValue(rewardDoc({ claimed_at: null }));
    await expect(approveReward("rw1", {})).rejects.toMatchObject({ status: 409 });
    expect(ReferralReward.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("approves with the auto-detected network and leaves data to be sent manually", async () => {
    const r = await approveReward("rw1", { adminId: "A1" });
    const set = ReferralReward.findOneAndUpdate.mock.calls[0][1].$set;
    expect(set).toMatchObject({ status: "approved", phone: "+2348031234567", network: "mtn", approved_by: "A1" });
    expect(provider.creditVtpass).not.toHaveBeenCalled(); // manual provider
    expect(r).toBeTruthy();
  });

  it("refuses when the referrer has no phone number", async () => {
    Customer.findById.mockReturnValue({ select: async () => ({ phone_number: "", phone_normalized: undefined }) });
    await expect(approveReward("rw1", {})).rejects.toThrow(/no valid phone/);
    expect(ReferralReward.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("refuses non-Nigerian numbers", async () => {
    Customer.findById.mockReturnValue({ select: async () => ({ phone_normalized: "+447911123456" }) });
    await expect(approveReward("rw1", {})).rejects.toThrow(/Nigerian/);
  });

  it("asks for a network when it can't be detected, and accepts an admin override", async () => {
    Customer.findById.mockReturnValue({ select: async () => ({ phone_normalized: "+2347071234567" }) });
    await expect(approveReward("rw1", {})).rejects.toThrow(/choose one/);
    await approveReward("rw1", { network: "Airtel" });
    expect(ReferralReward.findOneAndUpdate.mock.calls[0][1].$set.network).toBe("airtel");
  });

  it("cannot approve twice", async () => {
    ReferralReward.findById.mockResolvedValue(rewardDoc({ status: "credited" }));
    await expect(approveReward("rw1", {})).rejects.toMatchObject({ status: 409 });
    ReferralReward.findById.mockResolvedValue(rewardDoc());
    ReferralReward.findOneAndUpdate.mockResolvedValue(null); // lost a race
    await expect(approveReward("rw1", {})).rejects.toMatchObject({ status: 409 });
  });

  it("with an automatic provider, approving sends the data and marks it credited", async () => {
    provider.providerName.mockReturnValue("vtpass");
    provider.creditVtpass.mockResolvedValue({ outcome: "credited", reference: "TX1" });
    ReferralReward.updateOne.mockResolvedValue({});
    await approveReward("rw1", { adminId: "A1" });
    expect(provider.creditVtpass).toHaveBeenCalledWith({ requestId: "202601011200rw1", network: "mtn", localPhone: "08031234567" });
    const statuses = ReferralReward.findOneAndUpdate.mock.calls.map((c) => c[1].$set.status);
    expect(statuses).toEqual(["approved", "credited"]);
    expect(notifyUser).toHaveBeenCalled();
  });

  it("keeps an unconfirmed provider call as 'processing' (never silently re-sent)", async () => {
    provider.providerName.mockReturnValue("vtpass");
    provider.creditVtpass.mockResolvedValue({ outcome: "processing", reason: "timeout" });
    ReferralReward.updateOne.mockResolvedValue({});
    await approveReward("rw1", {});
    const last = ReferralReward.findOneAndUpdate.mock.calls.at(-1)[1].$set;
    expect(last.status).toBe("processing");
  });
});

describe("reject / markCredited / checkStatus", () => {
  it("rejects with a reason", async () => {
    await rejectReward("rw1", { adminId: "A1", reason: "Fake accounts" });
    expect(ReferralReward.findOneAndUpdate.mock.calls[0][1].$set).toMatchObject({ status: "rejected", rejected_reason: "Fake accounts" });
  });
  it("cannot reject something already credited", async () => {
    ReferralReward.findOneAndUpdate.mockResolvedValue(null);
    await expect(rejectReward("rw1", {})).rejects.toMatchObject({ status: 409 });
  });
  it("marks an approved reward credited and notifies the referrer", async () => {
    await markCredited("rw1", { adminId: "A1", reference: "MTN-123" });
    expect(ReferralReward.findOneAndUpdate.mock.calls[0][0].status.$in).toEqual(["approved", "processing", "failed"]);
    expect(notifyUser).toHaveBeenCalled();
  });
  it("cannot mark credited before approval", async () => {
    ReferralReward.findOneAndUpdate.mockResolvedValue(null);
    await expect(markCredited("rw1", {})).rejects.toMatchObject({ status: 409 });
  });
  it("only re-checks rewards that are processing", async () => {
    await expect(checkStatus("rw1")).rejects.toMatchObject({ status: 409 });
  });
});

describe("VTpass helpers", () => {
  it("maps provider responses", () => {
    expect(interpretVtpass({ code: "000", content: { transactions: { status: "delivered", transactionId: "T1" } } })).toEqual({ outcome: "credited", reference: "T1" });
    expect(interpretVtpass({ code: "000", content: { transactions: { status: "pending" } } }).outcome).toBe("processing");
    expect(interpretVtpass({ code: "000", content: { transactions: { status: "failed" } } }).outcome).toBe("failed");
    expect(interpretVtpass({ code: "016", response_description: "TRANSACTION FAILED" })).toMatchObject({ outcome: "failed", reason: "TRANSACTION FAILED" });
  });
  it("builds a Lagos-time stamp", () => {
    expect(lagosStamp(new Date("2026-03-04T23:30:00Z"))).toBe("202603050030"); // UTC+1 crosses midnight
  });
});
