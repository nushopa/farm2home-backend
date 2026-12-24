jest.mock("../models/ShippingZone", () => ({
  findOne: jest.fn(),
}));
jest.mock("../models/DeliveryQuote", () => ({ create: jest.fn(), findOne: jest.fn() }));
jest.mock("../models/DeliveryProviderConfig", () => ({ findOne: jest.fn() }));
jest.mock("../models/PriceList", () => ({ findOne: jest.fn() }));
jest.mock("../models/Cart", () => ({ find: jest.fn() }));
jest.mock("../models/StoreSetting", () => ({
  findOne: jest.fn(() => ({ lean: jest.fn().mockResolvedValue(null) })),
}));

const ShippingZone = require("../models/ShippingZone");
const DeliveryQuote = require("../models/DeliveryQuote");
const PriceList = require("../models/PriceList");
const Cart = require("../models/Cart");
const {
  parseWeightFromLabel,
  totalWeightKg,
  billableWeightKg,
  shippingQuoteForZone,
} = require("../lib/shipping");
const { getDeliveryOptions } = require("../controllers/delivery.controller");

function createRes() {
  return { status: jest.fn().mockReturnThis(), send: jest.fn() };
}

function mockCart(lines) {
  Cart.find.mockReturnValue({
    populate: jest.fn().mockResolvedValue(lines),
  });
}

describe("export shipping weight calculation", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("parses kg weight from option labels and sums line weights", () => {
    expect(parseWeightFromLabel("10kg bag")).toBe(10);
    expect(parseWeightFromLabel("2.5 KG pack")).toBe(2.5);
    expect(parseWeightFromLabel("Family size")).toBeNull();

    const total = totalWeightKg([
      { product_quatity: 2, weight_kg: 3 },
      { product_quatity: 1, price_option_label: "5kg bag" },
      { product_quatity: 4 },
    ]);
    expect(total).toBe(15);
    expect(billableWeightKg(total, 20)).toBe(20);
    expect(billableWeightKg(total, 10)).toBe(15);
  });

  it("quotes the billable weight times rate plus handling fee", () => {
    const quote = shippingQuoteForZone(
      { country: "GB", ratePerKg: 2000, handlingFee: 1000, minKg: 3 },
      [{ product_quatity: 2, weight_kg: 3 }, { product_quatity: 1 }],
    );

    expect(quote).toEqual(
      expect.objectContaining({
        country: "GB",
        country_name: "United Kingdom",
        total_weight_kg: 7,
        billable_weight_kg: 7,
        rate_per_kg: 2000,
        handling_fee: 1000,
        min_kg: 3,
        fee: 15000,
      }),
    );
  });
});

describe("getDeliveryOptions for export addresses", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    PriceList.findOne.mockResolvedValue({ estimatePrice: 800 });
    DeliveryQuote.create.mockImplementation(async (quote) => ({
      ...quote,
      _id: `quote-${quote.delivery_mode}`,
    }));
    ShippingZone.findOne.mockResolvedValue({
      country: "GB",
      ratePerKg: 3000,
      handlingFee: 5000,
      minKg: 10,
      active: true,
    });
    mockCart([
      {
        product_id: { _id: "p1", product_name: "Rice", product_price: 2600, weight_kg: 2 },
        product_quatity: 2,
      },
      {
        product_id: { _id: "p2", product_name: "Beans", product_price: 1000 },
        product_quatity: 1,
      },
    ]);
  });

  it("quotes export shipping by weight and disables fast delivery", async () => {
    const res = createRes();

    await getDeliveryOptions(
      {
        userId: "customer-1",
        body: {
          customer_id: "customer-1",
          address: { address: "1 Downing Street", city: "London", country: "GB" },
        },
      },
      res,
      jest.fn(),
    );

    expect(ShippingZone.findOne).toHaveBeenCalledWith({ country: "GB", active: true });
    expect(PriceList.findOne).not.toHaveBeenCalled();
    expect(DeliveryQuote.create).toHaveBeenCalledTimes(1);
    expect(DeliveryQuote.create).toHaveBeenCalledWith(
      expect.objectContaining({
        delivery_mode: "standard",
        delivery_fee: 35000,
        address: expect.objectContaining({ country: "GB", city: "London" }),
      }),
    );
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.send).toHaveBeenCalledWith({
      options: {
        standard: expect.objectContaining({
          deliveryMode: "standard",
          deliveryFee: 35000,
          quoteId: "quote-standard",
        }),
        fast: {
          available: false,
          message: "Fast delivery is not available for export orders.",
        },
      },
      shipping: expect.objectContaining({
        country: "GB",
        total_weight_kg: 5,
        billable_weight_kg: 10,
        fee: 35000,
      }),
    });
  });

  it("charges actual weight when it exceeds the zone minimum", async () => {
    ShippingZone.findOne.mockResolvedValue({
      country: "GB",
      ratePerKg: 3000,
      handlingFee: 5000,
      minKg: 3,
      active: true,
    });
    const res = createRes();

    await getDeliveryOptions(
      {
        userId: "customer-1",
        body: {
          customer_id: "customer-1",
          address: { city: "London", country: "GB" },
        },
      },
      res,
      jest.fn(),
    );

    expect(DeliveryQuote.create).toHaveBeenCalledWith(
      expect.objectContaining({ delivery_fee: 20000 }),
    );
  });

  it("rejects countries the admin has not enabled for shipping", async () => {
    ShippingZone.findOne.mockResolvedValue(null);
    const res = createRes();

    await getDeliveryOptions(
      {
        userId: "customer-1",
        body: {
          customer_id: "customer-1",
          address: { city: "New York", country: "US" },
        },
      },
      res,
      jest.fn(),
    );

    expect(res.status).toHaveBeenCalledWith(422);
    expect(res.send).toHaveBeenCalledWith({
      message: "Shipping is not available to United States yet.",
    });
    expect(DeliveryQuote.create).not.toHaveBeenCalled();
  });
});
