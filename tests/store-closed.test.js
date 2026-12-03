// Covers the admin "market closed" switch and per-product disable flag.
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
jest.mock("../lib/util/deliverNotification", () => ({
  notifyAdminAction: jest.fn(),
  notifyCustomerAudience: jest.fn(),
  notifyUser: jest.fn(),
  escapeHtml: (v) => v,
}));

jest.mock("../models/StoreSetting", () => ({
  findOne: jest.fn(),
  findOneAndUpdate: jest.fn(),
}));
jest.mock("../models/Order", () => ({}));
jest.mock("../models/PendingOrder", () => ({
  create: jest.fn(),
  findOneAndUpdate: jest.fn(),
}));
jest.mock("../models/Cart", () => ({
  find: jest.fn(),
  findOne: jest.fn(),
  findById: jest.fn(),
  create: jest.fn(),
}));
jest.mock("../models/Product", () => ({ findById: jest.fn() }));
jest.mock("../models/PriceList", () => ({ findOne: jest.fn() }));
jest.mock("../models/DeliveryQuote", () => ({
  findOne: jest.fn(),
  create: jest.fn(),
}));
jest.mock("../models/DeliveryProviderConfig", () => ({
  findOne: jest.fn(),
  findOneAndUpdate: jest.fn(),
}));

const StoreSetting = require("../models/StoreSetting");
const Cart = require("../models/Cart");
const Product = require("../models/Product");
const PendingOrder = require("../models/PendingOrder");
const PriceList = require("../models/PriceList");
const DeliveryQuote = require("../models/DeliveryQuote");
const DeliveryProviderConfig = require("../models/DeliveryProviderConfig");
const {
  getStoreStatus,
  setStoreStatus,
  DEFAULT_CLOSED_MESSAGE,
} = require("../lib/util/storeStatus");
const { addToCart, addToQuatity } = require("../controllers/cart.controller");
const { initializeTransaction } = require("../controllers/payment.controller");
const { getDeliveryOptions } = require("../controllers/delivery.controller");

const res = () => ({ status: jest.fn().mockReturnThis(), send: jest.fn() });
const storeDoc = (doc) =>
  StoreSetting.findOne.mockReturnValue({
    lean: jest.fn().mockResolvedValue(doc),
  });
const open = () => storeDoc(null);
const closed = (closed_message = "") =>
  storeDoc({ is_open: false, closed_message });

beforeEach(() => {
  jest.clearAllMocks();
  open();
});

describe("getStoreStatus", () => {
  it("treats a missing settings document as open", async () => {
    await expect(getStoreStatus()).resolves.toMatchObject({
      is_open: true,
      message: "",
    });
  });

  it("returns the admin's message, or a default, when closed", async () => {
    closed("Back at 9am");
    await expect(getStoreStatus()).resolves.toMatchObject({
      is_open: false,
      message: "Back at 9am",
    });

    closed("");
    const status = await getStoreStatus();
    expect(status.message).toBe(DEFAULT_CLOSED_MESSAGE);
  });

  it("setStoreStatus upserts the single settings document", async () => {
    StoreSetting.findOneAndUpdate.mockResolvedValue({});
    await setStoreStatus({ is_open: false, closed_message: "  Closed  " });
    expect(StoreSetting.findOneAndUpdate).toHaveBeenCalledWith(
      { key: "store" },
      { $set: { is_open: false, closed_message: "Closed" } },
      { upsert: true },
    );
  });
});

describe("cart", () => {
  it("rejects add-to-cart while the market is closed", async () => {
    closed();
    const r = res();
    await addToCart({ body: { product_id: "p1", customer_id: "c1" } }, r);
    expect(r.status).toHaveBeenCalledWith(403);
    expect(r.send).toHaveBeenCalledWith(
      expect.objectContaining({ code: "STORE_CLOSED" }),
    );
    expect(Cart.create).not.toHaveBeenCalled();
  });

  it("rejects add-to-cart for a disabled product", async () => {
    Product.findById.mockResolvedValue({
      product_name: "Yam",
      is_disabled: true,
    });
    const r = res();
    await addToCart({ body: { product_id: "p1", customer_id: "c1" } }, r);
    expect(r.status).toHaveBeenCalledWith(400);
    expect(r.send).toHaveBeenCalledWith(
      expect.objectContaining({ code: "PRODUCT_DISABLED" }),
    );
    expect(Cart.create).not.toHaveBeenCalled();
  });

  it("still adds an enabled product while the market is open", async () => {
    Product.findById.mockResolvedValue({ product_name: "Yam" });
    Cart.findOne.mockResolvedValue(null);
    Cart.create.mockResolvedValue({ populate: jest.fn().mockResolvedValue({}) });
    const r = res();
    await addToCart({ body: { product_id: "p1", customer_id: "c1" } }, r);
    expect(r.status).toHaveBeenCalledWith(200);
    expect(Cart.create).toHaveBeenCalled();
  });

  it("blocks quantity increases while closed or for a disabled product", async () => {
    const item = { product_quatity: 1, save: jest.fn(), product_id: {} };
    Cart.findById.mockReturnValue({ populate: jest.fn().mockResolvedValue(item) });

    closed();
    let r = res();
    await addToQuatity({ body: { id: "x" } }, r);
    expect(r.status).toHaveBeenCalledWith(403);

    open();
    item.product_id = { product_name: "Yam", is_disabled: true };
    r = res();
    await addToQuatity({ body: { id: "x" } }, r);
    expect(r.status).toHaveBeenCalledWith(400);
    expect(item.save).not.toHaveBeenCalled();
  });
});

describe("checkout", () => {
  const body = {
    customer_id: "c1",
    address: { city: "Ikeja" },
    delivery_quote_id: "q1",
    email: "a@b.com",
  };

  it("does not start a payment while the market is closed", async () => {
    closed("Closed for the night");
    const r = res();
    await initializeTransaction(
      { body, userId: "c1", customer: { _id: "c1", role: 2001, email: "a@b.com" } },
      r,
    );
    expect(r.status).toHaveBeenCalledWith(403);
    expect(r.send).toHaveBeenCalledWith({
      message: "Closed for the night",
      code: "STORE_CLOSED",
    });
    expect(PendingOrder.create).not.toHaveBeenCalled();
  });

  it("refuses a cart that contains a disabled product", async () => {
    DeliveryQuote.findOne.mockResolvedValue({
      address: { city: "Ikeja" },
      delivery_mode: "standard",
      delivery_fee: 500,
    });
    Cart.find.mockReturnValue({
      populate: jest.fn().mockResolvedValue([
        {
          product_id: {
            _id: "p1",
            product_name: "Yam",
            product_price: 5000,
            is_disabled: true,
          },
          product_quatity: 1,
        },
      ]),
    });
    PendingOrder.create.mockResolvedValue({ _id: "pending" });
    const r = res();
    await initializeTransaction(
      { body, userId: "c1", customer: { _id: "c1", role: 2001, email: "a@b.com" } },
      r,
    );
    expect(r.status).toHaveBeenCalledWith(400);
    expect(r.send.mock.calls[0][0].message).toMatch(/Yam.*unavailable/);
    expect(PendingOrder.create).not.toHaveBeenCalled();
  });

  it("does not issue delivery quotes while the market is closed", async () => {
    closed();
    PriceList.findOne.mockResolvedValue({ estimatePrice: 800 });
    DeliveryProviderConfig.findOne.mockResolvedValue(null);
    const r = res();
    await getDeliveryOptions(
      { userId: "c1", body: { customer_id: "c1", address: { city: "Ikeja" } } },
      r,
    );
    expect(r.status).toHaveBeenCalledWith(403);
    expect(DeliveryQuote.create).not.toHaveBeenCalled();
  });
});
