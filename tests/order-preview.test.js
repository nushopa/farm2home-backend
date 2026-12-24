jest.mock("../models/CheckOut", () => ({}));
jest.mock("../models/PriceList", () => ({ findOne: jest.fn() }));
jest.mock("../models/Cart", () => ({ find: jest.fn() }));

const Cart = require("../models/Cart");
const { orderPreview } = require("../controllers/checkout.controller");

function mockCart(lines) {
  Cart.find.mockReturnValue({
    populate: jest.fn().mockResolvedValue(
      lines.map(({ id = "product-1", price = 2600, qty = 1, disabled = false }) => ({
        product_id: {
          _id: id,
          product_price: price,
          is_disabled: disabled,
        },
        product_quatity: qty,
      })),
    ),
  });
}

function createRes() {
  return { status: jest.fn().mockReturnThis(), send: jest.fn() };
}

describe("orderPreview", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("returns local classification and fee split for a regular Nigerian order", async () => {
    mockCart([{ qty: 2, price: 2600 }]);
    const res = createRes();

    await orderPreview(
      {
        userId: "customer-1",
        body: {
          customer_id: "customer-1",
          address: { city: "Ikeja", country: "NG" },
        },
      },
      res,
      jest.fn(),
    );

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.send).toHaveBeenCalledWith(
      expect.objectContaining({
        order_type: "local",
        is_bulk: false,
        is_export: false,
        country: "NG",
        total_quantity: 2,
        subtotal: 5200,
        service_fee: 780,
        service_fee_rate: 0.15,
      }),
    );
  });

  it("flags a bulk local order using the bulk quantity rule", async () => {
    mockCart([{ qty: 12, price: 500 }]);
    const res = createRes();

    await orderPreview(
      {
        userId: "customer-1",
        body: {
          customer_id: "customer-1",
          address: { city: "Ikeja", country: "NG" },
        },
      },
      res,
      jest.fn(),
    );

    expect(res.send).toHaveBeenCalledWith(
      expect.objectContaining({
        order_type: "bulk",
        is_bulk: true,
        is_export: false,
        country: "NG",
        total_quantity: 12,
      }),
    );
  });

  it("flags an export order for a diaspora delivery address", async () => {
    mockCart([{ qty: 1, price: 2600 }]);
    const res = createRes();

    await orderPreview(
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

    expect(res.send).toHaveBeenCalledWith(
      expect.objectContaining({
        order_type: "export",
        is_bulk: false,
        is_export: true,
        country: "GB",
      }),
    );
  });

  it("skips disabled and unpriced lines", async () => {
    Cart.find.mockReturnValue({
      populate: jest.fn().mockResolvedValue([
        {
          product_id: { _id: "product-1", product_price: 2600, is_disabled: true },
          product_quatity: 20,
        },
        {
          product_id: {
            _id: "product-2",
            product_price: 1000,
            price_options: [{ _id: "opt-1", price: 2000, units: 1 }],
          },
          product_quatity: 1,
        },
        {
          product_id: null,
          product_quatity: 5,
        },
      ]),
    });
    const res = createRes();

    await orderPreview(
      {
        userId: "customer-1",
        body: { customer_id: "customer-1", address: { city: "Ikeja" } },
      },
      res,
      jest.fn(),
    );

    expect(res.send).toHaveBeenCalledWith(
      expect.objectContaining({
        subtotal: 0,
        total_quantity: 0,
        order_type: "local",
      }),
    );
  });

  it("rejects previews for another customer", async () => {
    const res = createRes();

    await orderPreview(
      {
        userId: "customer-1",
        body: { customer_id: "customer-2", address: { city: "Ikeja" } },
      },
      res,
      jest.fn(),
    );

    expect(res.status).toHaveBeenCalledWith(403);
    expect(Cart.find).not.toHaveBeenCalled();
  });
});
