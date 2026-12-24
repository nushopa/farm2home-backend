process.env.SQUAD_SECRET_KEY = "sandbox_sk_test";
process.env.SQUAD_BASE_URL = "https://sandbox-api-d.squadco.com";

jest.mock("axios", () => {
  const axios = jest.fn();
  axios.post = jest.fn();
  return axios;
});
jest.mock("../lib/firebaseAdmin", () => ({
  getCredential: jest.fn(),
  admin: { messaging: () => ({ send: jest.fn() }) },
}));
jest.mock("../lib/util/notifyOrderPlaced", () => {
  const fn = jest.fn();
  fn.notifyOrderPlaced = fn;
  return fn;
});
jest.mock("../models/Order", () => ({}));
jest.mock("../models/Product", () => ({}));
jest.mock("../models/PendingOrder", () => ({ create: jest.fn() }));
jest.mock("../models/Cart", () => ({ find: jest.fn() }));
jest.mock("../models/PriceList", () => ({ findOne: jest.fn() }));
jest.mock("../models/DeliveryQuote", () => ({ findOne: jest.fn() }));
jest.mock("../models/ShippingZone", () => ({ findOne: jest.fn() }));
jest.mock("../models/StoreSetting", () => ({
  findOne: jest.fn(() => ({ lean: jest.fn().mockResolvedValue(null) })),
}));

const axios = require("axios");
const PendingOrder = require("../models/PendingOrder");
const Cart = require("../models/Cart");
const PriceList = require("../models/PriceList");
const DeliveryQuote = require("../models/DeliveryQuote");
const ShippingZone = require("../models/ShippingZone");
const { initializeTransaction } = require("../controllers/payment.controller");

describe("initializeTransaction export shipping fallback", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    ShippingZone.findOne.mockResolvedValue({
      country: "GB",
      ratePerKg: 3000,
      handlingFee: 5000,
      minKg: 10,
      active: true,
    });
    Cart.find.mockReturnValue({
      populate: jest.fn().mockResolvedValue([
        {
          product_id: {
            _id: "product-1",
            product_name: "Rice",
            product_price: 2600,
            weight_kg: 2,
          },
          product_quatity: 2,
        },
      ]),
    });
    PendingOrder.create.mockImplementation(async (pending) => ({
      ...pending,
      _id: "pending-1",
    }));
    axios.post.mockResolvedValue({
      data: { data: { checkout_url: "https://pay.example/checkout" } },
    });
  });

  it("prices an export order from the active shipping zone when no quote is supplied", async () => {
    const res = { status: jest.fn().mockReturnThis(), send: jest.fn() };

    await initializeTransaction(
      {
        userId: "customer-1",
        customer: { _id: "customer-1", role: 2001, email: "customer@example.com" },
        body: {
          customer_id: "customer-1",
          address: { city: "London", country: "GB", address: "1 Downing Street" },
          email: "customer@example.com",
        },
      },
      res,
    );

    expect(DeliveryQuote.findOne).not.toHaveBeenCalled();
    expect(PriceList.findOne).not.toHaveBeenCalled();
    expect(ShippingZone.findOne).toHaveBeenCalledWith({ country: "GB", active: true });
    expect(PendingOrder.create).toHaveBeenCalledWith(
      expect.objectContaining({
        delivery_fee: 35000,
        total_weight_kg: 4,
        subtotal: 5200,
        service_fee: 780,
        order_type: "export",
        is_bulk: false,
        country: "GB",
        amount: 40980,
        products: [
          expect.objectContaining({
            product_id: "product-1",
            product_quatity: 2,
            weight_kg: 2,
            line_weight_kg: 4,
          }),
        ],
      }),
    );
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.send).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 40980,
        order_type: "export",
        country: "GB",
      }),
    );
  });

  it("rejects an export order with no active shipping zone", async () => {
    ShippingZone.findOne.mockResolvedValue(null);
    const res = { status: jest.fn().mockReturnThis(), send: jest.fn() };

    await initializeTransaction(
      {
        userId: "customer-1",
        customer: { _id: "customer-1", role: 2001, email: "customer@example.com" },
        body: {
          customer_id: "customer-1",
          address: { city: "New York", country: "US" },
          email: "customer@example.com",
        },
      },
      res,
    );

    expect(PendingOrder.create).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(422);
    expect(res.send).toHaveBeenCalledWith({
      message: "Shipping is not available to United States yet.",
    });
  });
});
