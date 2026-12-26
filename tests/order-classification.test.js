process.env.SQUAD_SECRET_KEY = "sandbox_sk_test";
process.env.SQUAD_BASE_URL = "https://sandbox-api-d.squadco.com";

jest.mock("axios", () => {
  const axios = jest.fn();
  axios.post = jest.fn();
  axios.get = jest.fn();
  return axios;
});

jest.mock("../lib/firebaseAdmin", () => ({
  getCredential: jest.fn(),
  admin: { messaging: () => ({ send: jest.fn() }) },
}));
jest.mock("../lib/util/notifyOrderPlaced", () => ({
  notifyOrderPlaced: jest.fn().mockResolvedValue(),
}));
jest.mock("../lib/referral", () => ({
  recordQualifiedOrder: jest.fn().mockResolvedValue(),
}));
jest.mock("../models/AnalyticsEvent", () => ({
  create: jest.fn().mockResolvedValue({}),
}));

jest.mock("../models/Order", () => ({
  findOne: jest.fn(),
  create: jest.fn(),
}));
jest.mock("../models/PendingOrder", () => ({
  create: jest.fn(),
  findById: jest.fn(),
  findOne: jest.fn(),
  findOneAndUpdate: jest.fn(),
}));
jest.mock("../models/Cart", () => ({
  find: jest.fn(),
  deleteMany: jest.fn(),
}));
jest.mock("../models/PriceList", () => ({ findOne: jest.fn() }));
jest.mock("../models/Product", () => ({
  updateOne: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
  find: jest.fn(),
}));
jest.mock("../models/DeliveryQuote", () => ({ findOne: jest.fn() }));
jest.mock("../models/StoreSetting", () => ({
  findOne: jest.fn(() => ({ lean: jest.fn().mockResolvedValue(null) })),
}));

const axios = require("axios");
const Order = require("../models/Order");
const PendingOrder = require("../models/PendingOrder");
const Cart = require("../models/Cart");
const DeliveryQuote = require("../models/DeliveryQuote");
const {
  classifyOrder,
  normalizeCountry,
  addressCountry,
} = require("../lib/orderClassification");
const {
  initializeTransaction,
  getOrderStatus,
} = require("../controllers/payment.controller");

describe("order classification rules", () => {
  it("treats an ordinary Nigerian order as local", () => {
    const result = classifyOrder({
      lines: [{ product_quatity: 2, unit_price: 2600 }],
      address: { city: "Ikeja", country: "NG" },
    });
    expect(result).toMatchObject({
      order_type: "local",
      is_bulk: false,
      country: "NG",
      total_quantity: 2,
    });
  });

  it("defaults a missing country to Nigeria", () => {
    expect(addressCountry({ city: "Ikeja" })).toBe("NG");
    expect(classifyOrder({ lines: [], address: {} }).order_type).toBe("local");
  });

  it("marks large quantities as bulk", () => {
    const lines = Array.from({ length: 10 }, () => ({
      product_quatity: 1,
      unit_price: 500,
    }));
    const result = classifyOrder({ lines, address: { country: "NG" } });
    expect(result.order_type).toBe("bulk");
    expect(result.is_bulk).toBe(true);
  });

  it("marks large subtotals as bulk", () => {
    const result = classifyOrder({
      lines: [{ product_quatity: 1, unit_price: 120000 }],
      address: { country: "NG" },
    });
    expect(result.order_type).toBe("bulk");
    expect(result.is_bulk).toBe(true);
  });

  it("respects an explicit is_bulk flag", () => {
    const result = classifyOrder({
      lines: [{ product_quatity: 1, unit_price: 1000 }],
      address: { country: "NG" },
      is_bulk: true,
    });
    expect(result.order_type).toBe("bulk");
    expect(result.is_bulk).toBe(true);
  });

  it("marks addresses outside Nigeria as export", () => {
    expect(normalizeCountry("Nigeria")).toBe("NG");
    expect(normalizeCountry("gb")).toBe("GB");
    expect(normalizeCountry("Canada")).toBe("CA");
    expect(normalizeCountry("not a country")).toBe("");

    const result = classifyOrder({
      lines: [{ product_quatity: 1, unit_price: 1000 }],
      address: { city: "London", country: "GB" },
    });
    expect(result).toMatchObject({
      order_type: "export",
      is_bulk: false,
      country: "GB",
    });
  });

  it("keeps is_bulk on a large export order while order_type stays export", () => {
    const result = classifyOrder({
      lines: [{ product_quatity: 20, unit_price: 1000 }],
      address: { country: "US" },
    });
    expect(result.order_type).toBe("export");
    expect(result.is_bulk).toBe(true);
    expect(result.country).toBe("US");
  });
});

describe("payment stores order classification", () => {
  const makeRes = () => ({
    status: jest.fn().mockReturnThis(),
    send: jest.fn(),
  });

  beforeEach(() => {
    jest.clearAllMocks();
    Cart.find.mockReturnValue({
      populate: jest.fn().mockResolvedValue([
        {
          product_id: { _id: "product-1", product_price: 2600 },
          product_quatity: 2,
        },
      ]),
    });
    PendingOrder.create.mockImplementation(async (pending) => ({
      ...pending,
      _id: "64a000000000000000000004",
    }));
    axios.post.mockResolvedValue({
      data: { data: { checkout_url: "https://pay.example/checkout" } },
    });
  });

  it("marks a diaspora address as an export order", async () => {
    DeliveryQuote.findOne.mockResolvedValue({
      address: { city: "London", country: "GB" },
      delivery_mode: "standard",
      delivery_fee: 5000,
    });
    const res = makeRes();

    await initializeTransaction(
      {
        userId: "customer-1",
        customer: {
          _id: "customer-1",
          role: 2001,
          email: "customer@example.com",
        },
        body: {
          customer_id: "customer-1",
          address: { city: "London", country: "GB" },
          delivery_quote_id: "quote-export",
        },
      },
      res,
    );

    expect(PendingOrder.create).toHaveBeenCalledWith(
      expect.objectContaining({
        order_type: "export",
        is_bulk: false,
        country: "GB",
        subtotal: 5200,
        service_fee: 780,
        delivery_fee: 5000,
      }),
    );
    expect(res.send).toHaveBeenCalledWith(
      expect.objectContaining({
        order_type: "export",
        is_bulk: false,
        country: "GB",
      }),
    );
  });

  it("marks a bulk order from the explicit flag and bulk quantity", async () => {
    DeliveryQuote.findOne.mockResolvedValue({
      address: { city: "Ikeja", country: "NG" },
      delivery_mode: "standard",
      delivery_fee: 1000,
    });
    Cart.find.mockReturnValue({
      populate: jest.fn().mockResolvedValue([
        {
          product_id: { _id: "product-1", product_price: 2600 },
          product_quatity: 12,
        },
      ]),
    });
    const res = makeRes();

    await initializeTransaction(
      {
        userId: "customer-1",
        customer: {
          _id: "customer-1",
          role: 2001,
          email: "customer@example.com",
        },
        body: {
          customer_id: "customer-1",
          address: { city: "Ikeja", country: "NG" },
          delivery_quote_id: "quote-local",
        },
      },
      res,
    );

    expect(PendingOrder.create).toHaveBeenCalledWith(
      expect.objectContaining({
        order_type: "bulk",
        is_bulk: true,
        country: "NG",
      }),
    );
  });

  it("copies stored classification onto the fulfilled order", async () => {
    const pendingOrder = {
      _id: "64a000000000000000000004",
      customer_id: "64a000000000000000000003",
      address: { city: "London", country: "GB" },
      products: [
        {
          product_id: "64a000000000000000000002",
          product_quatity: 1,
          product_name: "Apples",
          unit_price: 1000,
        },
      ],
      amount: 2150,
      delivery_fee: 1000,
      subtotal: 1000,
      service_fee: 150,
      order_type: "export",
      is_bulk: true,
      country: "GB",
      delivery_mode: "standard",
      status: "pending",
    };
    const claimed = {
      ...pendingOrder,
      status: "processing",
      save: jest.fn().mockResolvedValue(),
    };
    const created = { orderID: "ref", order_type: "export" };
    const res = makeRes();

    Order.findOne.mockResolvedValue(null);
    Order.create.mockResolvedValue(created);
    PendingOrder.findById.mockResolvedValue(pendingOrder);
    PendingOrder.findOne.mockResolvedValue(pendingOrder);
    PendingOrder.findOneAndUpdate.mockResolvedValue(claimed);
    Cart.deleteMany.mockResolvedValue({ deletedCount: 1 });
    axios.get.mockResolvedValue({
      data: {
        data: {
          transaction_status: "Success",
          transaction_amount: 215000,
        },
      },
    });

    await getOrderStatus(
      {
        userId: pendingOrder.customer_id,
        params: { reference: "64a000000000000000000004" },
      },
      res,
    );

    expect(Order.create).toHaveBeenCalledWith(
      expect.objectContaining({
        order_type: "export",
        is_bulk: true,
        country: "GB",
        subtotal: 1000,
        service_fee: 150,
      }),
    );
  });

  it("derives classification for older pending orders without stored fields", async () => {
    const pendingOrder = {
      _id: "64a000000000000000000005",
      customer_id: "64a000000000000000000003",
      address: { city: "London", country: "GB" },
      products: [
        {
          product_id: "64a000000000000000000002",
          product_quatity: 12,
          product_name: "Apples",
          unit_price: 1000,
        },
      ],
      amount: 14950,
      delivery_fee: 1000,
      delivery_mode: "standard",
      status: "pending",
    };
    const claimed = {
      ...pendingOrder,
      status: "processing",
      save: jest.fn().mockResolvedValue(),
    };
    const created = { orderID: "ref" };
    const res = makeRes();

    Order.findOne.mockResolvedValue(null);
    Order.create.mockResolvedValue(created);
    PendingOrder.findById.mockResolvedValue(pendingOrder);
    PendingOrder.findOne.mockResolvedValue(pendingOrder);
    PendingOrder.findOneAndUpdate.mockResolvedValue(claimed);
    Cart.deleteMany.mockResolvedValue({ deletedCount: 1 });
    axios.get.mockResolvedValue({
      data: {
        data: {
          transaction_status: "Success",
          transaction_amount: 1495000,
        },
      },
    });

    await getOrderStatus(
      {
        userId: pendingOrder.customer_id,
        params: { reference: "64a000000000000000000005" },
      },
      res,
    );

    expect(Order.create).toHaveBeenCalledWith(
      expect.objectContaining({
        order_type: "export",
        is_bulk: true,
        country: "GB",
        subtotal: 12000,
        service_fee: 1950,
      }),
    );
  });
});
