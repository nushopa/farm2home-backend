jest.mock("../models/Department", () => ({ findOne: jest.fn() }));

const Department = require("../models/Department");
const { priceOf } = require("../lib/pricing");
const { resolveDepartment } = require("../lib/department");

const options = [
  { _id: "small", label: "2kg", price: 3000, units: 2 },
  { _id: "big", label: "10kg", price: 14000, units: 10 },
];
options.id = (id) => options.find((o) => o._id === id) || null;

describe("priceOf", () => {
  it("charges the chosen size, not the cheapest", () => {
    const picked = priceOf({ product_price: 3000, price_options: options }, "big");
    expect(picked).toMatchObject({ price: 14000, units: 10, label: "10kg", weightKg: 10 });
  });

  it("uses the base price when there are no sizes", () => {
    expect(priceOf({ product_price: 500, price_options: [] })).toEqual({
      price: 500,
      units: 1,
      weightKg: 1,
    });
  });

  it("rejects a size that no longer exists", () => {
    expect(() => priceOf({ product_name: "Rice", price_options: options }, "gone")).toThrow(/Rice/);
  });
});

describe("resolveDepartment", () => {
  beforeEach(() => jest.clearAllMocks());

  it("sends old apps to Groceries", async () => {
    Department.findOne.mockResolvedValue({ _id: "g" });
    const { filter } = await resolveDepartment(undefined);
    expect(Department.findOne).toHaveBeenCalledWith({ slug: "groceries", status: "live" });
    expect(filter).toEqual({ departmentId: "g" });
  });

  it("does not filter before the migration", async () => {
    Department.findOne.mockResolvedValue(null);
    expect((await resolveDepartment(undefined)).filter).toEqual({});
  });

  it("hides unknown or draft departments", async () => {
    Department.findOne.mockResolvedValue(null);
    await expect(resolveDepartment("pharmacy")).rejects.toMatchObject({ status: 404 });
  });
});
