jest.mock("../models/IngredientList", () => ({
  find: jest.fn(),
  findById: jest.fn(),
  create: jest.fn(),
  findByIdAndDelete: jest.fn(),
}));
jest.mock("../models/Product", () => ({ countDocuments: jest.fn(), find: jest.fn() }));
jest.mock("../lib/util/ingredientAssistant", () => ({
  runAssistant: jest.fn(),
  AssistantError: class AssistantError extends Error {},
}));
jest.mock("../models/Cart", () => ({
  findOne: jest.fn(),
  find: jest.fn(),
  create: jest.fn(),
}));
jest.mock("../lib/util/storeStatus", () => ({
  getStoreStatus: jest.fn(),
  sendStoreClosed: jest.fn((res, message) =>
    res.status(403).send({ code: "STORE_CLOSED", message }),
  ),
}));

const IngredientList = require("../models/IngredientList");
const Product = require("../models/Product");
const Cart = require("../models/Cart");
const { getStoreStatus } = require("../lib/util/storeStatus");
const ctrl = require("../controllers/ingredient.controller");

const A = "64b0000000000000000000a1";
const B = "64b0000000000000000000a2";
const LIST = "64b0000000000000000000c1";
const res = () => ({ status: jest.fn().mockReturnThis(), send: jest.fn() });
const sent = (r) => r.send.mock.calls[0][0];

// A mongoose-like query: awaitable AND .populate()-able.
const query = (value) => ({
  populate: jest.fn().mockResolvedValue(value),
  then: (ok, fail) => Promise.resolve(value).then(ok, fail),
});
const sortedQuery = (value) => ({ sort: jest.fn(() => query(value)) });

const product = (id, over = {}) => ({
  _id: id,
  product_name: `Product ${id.slice(-1)}`,
  product_price: 1000,
  product_total: 10,
  out_of_stock: false,
  is_disabled: false,
  ...over,
});
const list = (items, over = {}) => ({
  _id: LIST,
  name: "Jollof",
  is_active: true,
  items,
  save: jest.fn().mockResolvedValue(),
  toObject() {
    return { ...this, items: this.items };
  },
  ...over,
});

beforeEach(() => {
  jest.clearAllMocks();
  getStoreStatus.mockResolvedValue({ is_open: true, message: "" });
});

describe("admin: create / update", () => {
  it("requires a name and valid items", async () => {
    let r = res();
    await ctrl.create({ body: { name: "  " }, userId: "u" }, r, jest.fn());
    expect(r.status).toHaveBeenCalledWith(400);

    for (const items of [
      [{ product_id: "bad", quantity: 1 }],
      [{ product_id: A, quantity: 0 }],
      [{ product_id: A, quantity: 1.5 }],
      [{ product_id: A, quantity: 1 }, { product_id: A, quantity: 2 }],
    ]) {
      r = res();
      await ctrl.create({ body: { name: "X", items }, userId: "u" }, r, jest.fn());
      expect(r.status).toHaveBeenCalledWith(400);
    }
    expect(IngredientList.create).not.toHaveBeenCalled();
  });

  it("rejects products that no longer exist", async () => {
    Product.countDocuments.mockResolvedValue(0);
    const r = res();
    await ctrl.create(
      { body: { name: "X", items: [{ product_id: A, quantity: 1 }] }, userId: "u" },
      r,
      jest.fn(),
    );
    expect(r.status).toHaveBeenCalledWith(400);
    expect(sent(r).message).toMatch(/no longer exist/);
  });

  it("creates a list and returns totals", async () => {
    Product.countDocuments.mockResolvedValue(2);
    IngredientList.create.mockResolvedValue({ _id: LIST });
    IngredientList.findById.mockReturnValue(
      query(
        list([
          { product_id: product(A, { product_price: 1500 }), quantity: 2 },
          { product_id: product(B), quantity: 1 },
        ]),
      ),
    );
    const r = res();
    await ctrl.create(
      {
        body: {
          name: " Jollof ",
          items: [
            { product_id: A, quantity: 2 },
            { product_id: B },
          ],
        },
        userId: "admin1",
      },
      r,
      jest.fn(),
    );
    expect(r.status).toHaveBeenCalledWith(201);
    expect(IngredientList.create.mock.calls[0][0]).toMatchObject({
      name: "Jollof",
      created_by: "admin1",
      is_active: true,
    });
    expect(sent(r).list).toMatchObject({ item_count: 2, estimated_total: 4000 });
  });

  it("update changes details and saves", async () => {
    const doc = list([]);
    IngredientList.findById
      .mockReturnValueOnce(query(doc))
      .mockReturnValueOnce(query(list([])));
    const r = res();
    await ctrl.update(
      { params: { id: LIST }, body: { name: "New", is_active: false } },
      r,
      jest.fn(),
    );
    expect(doc.name).toBe("New");
    expect(doc.is_active).toBe(false);
    expect(doc.save).toHaveBeenCalled();
    expect(r.status).toHaveBeenCalledWith(200);
  });
});

describe("admin: items and delete", () => {
  it("add item rejects duplicates, adds new products", async () => {
    Product.countDocuments.mockResolvedValue(1);
    const doc = list([{ product_id: A, quantity: 1 }]);
    IngredientList.findById.mockReturnValue(query(doc));

    let r = res();
    await ctrl.addItem({ params: { id: LIST }, body: { product_id: A } }, r, jest.fn());
    expect(r.status).toHaveBeenCalledWith(409);

    r = res();
    await ctrl.addItem(
      { params: { id: LIST }, body: { product_id: B, quantity: 3 } },
      r,
      jest.fn(),
    );
    expect(doc.items).toContainEqual({ product_id: B, quantity: 3 });
    expect(r.status).toHaveBeenCalledWith(200);
  });

  it("update quantity validates and applies", async () => {
    const doc = list([{ product_id: A, quantity: 1 }]);
    IngredientList.findById.mockReturnValue(query(doc));

    let r = res();
    await ctrl.updateItem(
      { params: { id: LIST, productId: A }, body: { quantity: 0 } },
      r,
      jest.fn(),
    );
    expect(r.status).toHaveBeenCalledWith(400);

    r = res();
    await ctrl.updateItem(
      { params: { id: LIST, productId: A }, body: { quantity: 5 } },
      r,
      jest.fn(),
    );
    expect(doc.items[0].quantity).toBe(5);

    r = res();
    await ctrl.updateItem(
      { params: { id: LIST, productId: B }, body: { quantity: 1 } },
      r,
      jest.fn(),
    );
    expect(r.status).toHaveBeenCalledWith(404);
  });

  it("removes one item, and deletes the whole list", async () => {
    const doc = list([
      { product_id: A, quantity: 1 },
      { product_id: B, quantity: 1 },
    ]);
    IngredientList.findById.mockReturnValue(query(doc));
    let r = res();
    await ctrl.removeItem({ params: { id: LIST, productId: A } }, r, jest.fn());
    expect(doc.items).toEqual([{ product_id: B, quantity: 1 }]);

    IngredientList.findByIdAndDelete.mockResolvedValue({ _id: LIST });
    r = res();
    await ctrl.remove({ params: { id: LIST } }, r, jest.fn());
    expect(r.status).toHaveBeenCalledWith(200);

    IngredientList.findByIdAndDelete.mockResolvedValue(null);
    r = res();
    await ctrl.remove({ params: { id: LIST } }, r, jest.fn());
    expect(r.status).toHaveBeenCalledWith(404);
  });
});

describe("customers", () => {
  it("only lists active lists", async () => {
    IngredientList.find.mockReturnValue(sortedQuery([]));
    await ctrl.listActive({}, res(), jest.fn());
    expect(IngredientList.find).toHaveBeenCalledWith({ is_active: true });
  });

  it("hides inactive lists from the public endpoint", async () => {
    IngredientList.findById.mockReturnValue(query(list([], { is_active: false })));
    const r = res();
    await ctrl.getActive({ params: { id: LIST } }, r, jest.fn());
    expect(r.status).toHaveBeenCalledWith(404);
  });

  const withList = (items) =>
    IngredientList.findById.mockReturnValue(query(list(items)));
  const cartReturns = () =>
    Cart.find.mockReturnValue({ populate: jest.fn().mockResolvedValue([]) });

  it("is blocked while the market is closed", async () => {
    getStoreStatus.mockResolvedValue({ is_open: false, message: "Closed" });
    const r = res();
    await ctrl.addToCart({ params: { id: LIST }, userId: "c1" }, r, jest.fn());
    expect(r.status).toHaveBeenCalledWith(403);
    expect(Cart.create).not.toHaveBeenCalled();
  });

  it("adds new items, tops up existing ones (capped at stock), skips unavailable", async () => {
    const existing = { product_quatity: 8, save: jest.fn() };
    withList([
      { product_id: product(A), quantity: 2 }, // new
      { product_id: product(B, { product_total: 10 }), quantity: 5 }, // 8 + 5 -> cap 10
      { product_id: product("64b0000000000000000000a3", { is_disabled: true }), quantity: 1 },
      { product_id: product("64b0000000000000000000a4", { out_of_stock: true }), quantity: 1 },
    ]);
    Cart.findOne.mockImplementation(async ({ product_id }) =>
      String(product_id) === B ? existing : null,
    );
    cartReturns();

    const r = res();
    await ctrl.addToCart({ params: { id: LIST }, userId: "c1" }, r, jest.fn());

    expect(Cart.create).toHaveBeenCalledWith({
      customer_id: "c1",
      product_id: A,
      product_quatity: 2,
    });
    expect(existing.product_quatity).toBe(10);
    expect(existing.save).toHaveBeenCalled();
    const body = sent(r);
    expect(r.status).toHaveBeenCalledWith(200);
    expect(body.added.map((a) => a.quantity_added)).toEqual([2, 2]);
    expect(body.skipped.map((s) => s.reason)).toEqual([
      "currently unavailable",
      "out of stock",
    ]);
  });

  it("returns 409 when nothing can be added", async () => {
    withList([{ product_id: product(A, { out_of_stock: true }), quantity: 1 }]);
    const r = res();
    await ctrl.addToCart({ params: { id: LIST }, userId: "c1" }, r, jest.fn());
    expect(r.status).toHaveBeenCalledWith(409);
    expect(Cart.create).not.toHaveBeenCalled();
  });
});

describe("admin: a list is built from store products", () => {
  it("rejects a new list with no products", async () => {
    const r = res();
    await ctrl.create({ body: { name: "Empty", items: [] }, userId: "u" }, r, jest.fn());
    expect(r.status).toHaveBeenCalledWith(400);
    expect(IngredientList.create).not.toHaveBeenCalled();
  });
});

describe("assistant: Continue adds the suggested items to the cart", () => {
  const live = (id, over = {}) => ({ ...product(id, over), _id: id });

  it("adds orderable items, skips the rest, and uses live stock", async () => {
    Product.countDocuments.mockResolvedValue(2);
    Product.find.mockResolvedValue([live(A, { product_total: 2 }), live(B, { out_of_stock: true })]);
    Cart.findOne.mockResolvedValue(null);
    Cart.create.mockResolvedValue({});
    Cart.find.mockReturnValue({ populate: jest.fn().mockResolvedValue([]) });

    const r = res();
    await ctrl.assistantAddToCart(
      { userId: "cust", body: { items: [{ product_id: A, quantity: 5 }, { product_id: B, quantity: 1 }] } },
      r,
      jest.fn(),
    );
    expect(r.status).toHaveBeenCalledWith(200);
    expect(Cart.create).toHaveBeenCalledWith({
      customer_id: "cust",
      product_id: A,
      product_quatity: 2, // capped at stock
    });
    expect(sent(r).skipped).toHaveLength(1);
  });

  it("is blocked while the market is closed and rejects bad input", async () => {
    getStoreStatus.mockResolvedValue({ is_open: false, message: "Closed" });
    let r = res();
    await ctrl.assistantAddToCart({ userId: "c", body: { items: [] } }, r, jest.fn());
    expect(r.status).toHaveBeenCalledWith(403);

    getStoreStatus.mockResolvedValue({ is_open: true, message: "" });
    r = res();
    await ctrl.assistantAddToCart({ userId: "c", body: { items: [] } }, r, jest.fn());
    expect(r.status).toHaveBeenCalledWith(400);

    r = res();
    await ctrl.assistantAddToCart({ userId: "c", body: { items: [{ product_id: "x", quantity: 1 }] } }, r, jest.fn());
    expect(r.status).toHaveBeenCalledWith(400);
  });
});
