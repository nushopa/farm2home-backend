jest.mock("../models/ShippingZone", () => ({
  find: jest.fn(),
  findOne: jest.fn(),
  create: jest.fn(),
  findByIdAndUpdate: jest.fn(),
  findByIdAndDelete: jest.fn(),
}));

const ShippingZone = require("../models/ShippingZone");
const {
  listActiveShippingZones,
  listAllShippingZones,
  addShippingZone,
  updateShippingZone,
  deleteShippingZone,
} = require("../controllers/shippingZone.controller");

function createRes() {
  return { status: jest.fn().mockReturnThis(), send: jest.fn() };
}

function mockFindReturns(zones) {
  const sort = jest.fn().mockResolvedValue(zones);
  ShippingZone.find.mockReturnValue({ sort });
  return sort;
}

describe("shipping zone admin management", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("lists only active shipping countries publicly, with readable names", async () => {
    const sort = mockFindReturns([
      { country: "GB", ratePerKg: 3000, handlingFee: 5000, minKg: 10, active: true },
    ]);
    const res = createRes();

    await listActiveShippingZones({}, res, jest.fn());

    expect(ShippingZone.find).toHaveBeenCalledWith({ active: true });
    expect(sort).toHaveBeenCalledWith({ country: 1 });
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.send).toHaveBeenCalledWith({
      zones: [
        expect.objectContaining({
          country: "GB",
          name: "United Kingdom",
          ratePerKg: 3000,
        }),
      ],
    });
  });

  it("lists every shipping country for the admin", async () => {
    mockFindReturns([
      { country: "GB", active: false },
      { country: "US", active: true },
    ]);
    const res = createRes();

    await listAllShippingZones({}, res, jest.fn());

    expect(ShippingZone.find).toHaveBeenCalledWith();
    expect(res.send.mock.calls[0][0].zones).toHaveLength(2);
  });

  it("adds a shipping country with normalized code and numeric fees", async () => {
    ShippingZone.findOne.mockResolvedValue(null);
    ShippingZone.create.mockImplementation(async (zone) => ({ ...zone, _id: "zone-1" }));
    const res = createRes();

    await addShippingZone(
      {
        body: {
          country: "gb",
          ratePerKg: "3500",
          handlingFee: "2000",
          minKg: "12",
          active: true,
        },
      },
      res,
      jest.fn(),
    );

    expect(ShippingZone.create).toHaveBeenCalledWith({
      country: "GB",
      ratePerKg: 3500,
      handlingFee: 2000,
      minKg: 12,
      active: true,
    });
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.send).toHaveBeenCalledWith({
      data: expect.objectContaining({
        _id: "zone-1",
        country: "GB",
        name: "United Kingdom",
      }),
    });
  });

  it("rejects Nigeria and invalid fee/weight input", async () => {
    for (const body of [
      { country: "NG", ratePerKg: 3000 },
      { country: "GB", ratePerKg: -1 },
      { country: "GB", ratePerKg: 3000, handlingFee: -5 },
      { country: "GB", ratePerKg: 3000, minKg: 0 },
      { country: "GBR", ratePerKg: 3000 },
    ]) {
      const res = createRes();
      await addShippingZone({ body }, res, jest.fn());
      expect(res.status).toHaveBeenCalledWith(422);
    }
    expect(ShippingZone.create).not.toHaveBeenCalled();
  });

  it("does not create a duplicate shipping country", async () => {
    ShippingZone.findOne.mockResolvedValue({ country: "GB" });
    const res = createRes();

    await addShippingZone(
      { body: { country: "GB", ratePerKg: 3000 } },
      res,
      jest.fn(),
    );

    expect(res.status).toHaveBeenCalledWith(409);
    expect(ShippingZone.create).not.toHaveBeenCalled();
  });

  it("updates a shipping country and blocks duplicates", async () => {
    ShippingZone.findOne.mockResolvedValue(null);
    ShippingZone.findByIdAndUpdate.mockResolvedValue({
      _id: "zone-1",
      country: "US",
      ratePerKg: 4200,
      handlingFee: 1000,
      minKg: 10,
      active: false,
    });
    const res = createRes();

    await updateShippingZone(
      {
        body: {
          id: "zone-1",
          country: "US",
          ratePerKg: 4200,
          handlingFee: 1000,
          minKg: 10,
          active: false,
        },
      },
      res,
      jest.fn(),
    );

    expect(ShippingZone.findByIdAndUpdate).toHaveBeenCalledWith(
      "zone-1",
      {
        $set: {
          country: "US",
          ratePerKg: 4200,
          handlingFee: 1000,
          minKg: 10,
          active: false,
        },
      },
      { new: true, runValidators: true },
    );
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.send).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "Shipping country updated.",
        data: expect.objectContaining({ country: "US", name: "United States" }),
      }),
    );
  });

  it("requires an id and rejects duplicate country on update", async () => {
    let res = createRes();
    await updateShippingZone({ body: { country: "GB", ratePerKg: 3000 } }, res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(422);

    ShippingZone.findOne.mockResolvedValue({ country: "GB" });
    res = createRes();
    await updateShippingZone(
      { body: { id: "zone-1", country: "GB", ratePerKg: 3000 } },
      res,
      jest.fn(),
    );
    expect(res.status).toHaveBeenCalledWith(409);
    expect(ShippingZone.findByIdAndUpdate).not.toHaveBeenCalled();
  });

  it("returns 404 when updating or deleting a missing shipping country", async () => {
    ShippingZone.findOne.mockResolvedValue(null);
    ShippingZone.findByIdAndUpdate.mockResolvedValue(null);
    let res = createRes();
    await updateShippingZone(
      { body: { id: "missing", country: "GB", ratePerKg: 3000 } },
      res,
      jest.fn(),
    );
    expect(res.status).toHaveBeenCalledWith(404);

    ShippingZone.findByIdAndDelete.mockResolvedValue(null);
    res = createRes();
    await deleteShippingZone({ params: { id: "missing" } }, res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(404);

    ShippingZone.findByIdAndDelete.mockResolvedValue({ _id: "zone-1" });
    res = createRes();
    await deleteShippingZone({ params: { id: "zone-1" } }, res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(200);
  });
});
