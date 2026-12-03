jest.mock("../models/Order", () => ({ findOne: jest.fn(), findOneAndUpdate: jest.fn() }));
jest.mock("../models/Customer", () => ({ findById: jest.fn() }));
jest.mock("../models/Driver", () => ({ findById: jest.fn() }));
jest.mock("../lib/util/deliverNotification", () => ({
  notifyAdminAction: jest.fn().mockResolvedValue(),
  notifyUser: jest.fn().mockResolvedValue(),
}));
jest.mock("../lib/sendAssignmentEmail", () => ({ sendDetailedOrderAssignedEmail: jest.fn().mockResolvedValue() }));
jest.mock("../lib/util/sendEmail", () => ({ sendEmail: jest.fn().mockResolvedValue() }));
jest.mock("../controllers/order.controller", () => ({ notifyOrderStatus: jest.fn().mockResolvedValue() }));

const Order = require("../models/Order");
const Customer = require("../models/Customer");
const Driver = require("../models/Driver");
const { notifyUser } = require("../lib/util/deliverNotification");
const { assignDistributor, unassignDistributor } = require("../controllers/orderMarketRep.controller");
const { assignDriver, unassignDriver } = require("../controllers/orderDriver.controller");

const response = () => ({
  statusCode: 200,
  body: null,
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; },
});

const rep = (extra = {}) => ({
  _id: "64a000000000000000000001", role: 6000, status: "approved", profile_completed: true,
  first_name: "Musa", last_name: "Kola", email: "rep@example.com", phone_number: "08031234567",
  city: "Lagos", address: "1 Market Road", state: "Lagos", id_type: "national_id",
  date_of_birth: "1990-01-01", proof_Of_Identity: "https://files.example/id.png", ...extra,
});
const rider = (extra = {}) => ({
  _id: "64a000000000000000000002", status: true, review: true, firstName: "Ayo", lastName: "Bello",
  email: "rider@example.com", phoneNumber: "08031234567", dateOfBirth: "1990-01-01",
  address: "1 Delivery Road", workCity: "Lagos", vehicleType: "bike",
  proofOfIdentity: "https://files.example/id.png", licenseFile: "https://files.example/license.png", ...extra,
});

beforeEach(() => jest.clearAllMocks());

describe("market representative assignment", () => {
  it.each([
    ["not approved", { status: "pending" }],
    ["missing submitted information", { profile_completed: false, proof_Of_Identity: null }],
  ])("blocks a rep who is %s", async (_label, changes) => {
    Order.findOne.mockResolvedValue({ _id: "order1", distributor_assigned: null });
    Customer.findById.mockResolvedValue(rep(changes));
    const res = response();
    await assignDistributor(null, { body: { orderID: "order-1", distributorID: "64a000000000000000000001" } }, res);
    expect(res.statusCode).toBe(409);
    expect(Order.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("requires unassigning the current rep before reassigning", async () => {
    Order.findOne.mockResolvedValue({ _id: "order1", distributor_assigned: "rep0" });
    Customer.findById.mockResolvedValue(rep());
    const res = response();
    await assignDistributor(null, { body: { orderID: "order-1", distributorID: "64a000000000000000000001" } }, res);
    expect(res.statusCode).toBe(409);
    expect(Order.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("notifies the approved rep and customer when the assignment succeeds", async () => {
    const assignedOrder = { _id: "order1", orderID: "order-1", customer_id: "64a000000000000000000003", distributor_assigned: "64a000000000000000000001" };
    Order.findOne.mockResolvedValue({ _id: "order1", orderID: "order-1", customer_id: "64a000000000000000000003", distributor_assigned: null });
    Order.findOneAndUpdate.mockReturnValue({ populate: jest.fn().mockResolvedValue(assignedOrder) });
    Customer.findById.mockResolvedValueOnce(rep()).mockResolvedValueOnce({ _id: "64a000000000000000000003", first_name: "Ada" });
    const res = response();
    const io = { to: jest.fn(() => ({ emit: jest.fn() })) };
    await assignDistributor(io, { body: { orderID: "order-1", distributorID: "64a000000000000000000001" } }, res);
    expect(res.statusCode).toBe(200);
    expect(notifyUser).toHaveBeenCalledWith(io, expect.objectContaining({ role: 6000 }), expect.objectContaining({ category: "order_assigned" }));
    expect(notifyUser).toHaveBeenCalledWith(io, expect.objectContaining({ _id: "64a000000000000000000003" }), expect.objectContaining({ category: "market_rep_assigned" }));
  });
});

describe("rider assignment and unassignment", () => {
  it.each([
    ["not approved", { review: false }],
    ["not active", { status: false }],
    ["missing submitted documents", { licenseFile: "" }],
  ])("blocks a rider who is %s", async (_label, changes) => {
    Order.findOne.mockResolvedValue({ _id: "order1", driver_assigned: null });
    Driver.findById.mockResolvedValue(rider(changes));
    const res = response();
    await assignDriver(null, { body: { orderID: "order-1", driverID: "64a000000000000000000002" } }, res);
    expect(res.statusCode).toBe(409);
    expect(Order.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("notifies the rider and customer after assigning an approved rider", async () => {
    const assigned = { _id: "order1", orderID: "order-1", customer_id: "64a000000000000000000003", driver_assigned: "64a000000000000000000002" };
    Order.findOne.mockResolvedValue({ _id: "order1", orderID: "order-1", customer_id: "64a000000000000000000003", driver_assigned: null });
    Order.findOneAndUpdate.mockReturnValue({ populate: jest.fn().mockResolvedValue(assigned) });
    Driver.findById.mockResolvedValue(rider());
    Customer.findById.mockResolvedValue({ _id: "64a000000000000000000003", first_name: "Ada" });
    const res = response();
    await assignDriver({ to: jest.fn(() => ({ emit: jest.fn() })) }, { body: { orderID: "order-1", driverID: "64a000000000000000000002" } }, res);
    expect(res.statusCode).toBe(200);
    expect(notifyUser).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ _id: "64a000000000000000000002" }), expect.objectContaining({ userModel: "Drivers", category: "order_assigned" }));
    expect(notifyUser).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ _id: "64a000000000000000000003" }), expect.objectContaining({ category: "rider_assigned" }));
  });

  it("sends an unassignment notice through the supplied socket context", async () => {
    Order.findOne.mockResolvedValue({ _id: "order1", orderID: "order-1", driver_assigned: "64a000000000000000000002", status: "driver assigned" });
    Order.findOneAndUpdate.mockResolvedValue({ _id: "order1", orderID: "order-1", driver_assigned: null });
    Driver.findById.mockResolvedValue(rider());
    Customer.findById.mockResolvedValue(null);
    const io = { to: jest.fn(() => ({ emit: jest.fn() })) };
    const res = response();
    await unassignDriver(io, { body: { orderID: "order-1", driverID: "64a000000000000000000002" } }, res);
    expect(res.statusCode).toBe(200);
    expect(notifyUser).toHaveBeenCalledWith(io, expect.objectContaining({ _id: "64a000000000000000000002" }), expect.objectContaining({ category: "order_unassigned" }));
  });
});
