jest.mock("../config/cloud", () =>
  jest.fn().mockResolvedValue({ secure_url: "https://img", public_id: "p1" }),
);
jest.mock("cloudinary", () => ({ v2: { uploader: { destroy: jest.fn() } } }));
jest.mock("../lib/util/deliverNotification", () => ({
  notifyAdminAction: jest.fn(),
  notifyCustomerAudience: jest.fn(),
}));
jest.mock("../models/Product", () => ({ exists: jest.fn() }));

const saved = [];
jest.mock("../models/Advert", () => {
  const Advert = function (data) {
    Object.assign(this, data, { _id: "adv1" });
    this.save = jest.fn(async () => saved.push(this));
    this.populate = jest.fn().mockResolvedValue(this);
  };
  Advert.find = jest.fn();
  Advert.findById = jest.fn();
  return Advert;
});

const Advert = require("../models/Advert");
const Product = require("../models/Product");
const { uploadAdvert, getAdverts, editAdvert } = require("../controllers/advert.controller");

const PRODUCT = "64b0000000000000000000a1";
const res = () => ({ status: jest.fn().mockReturnThis(), json: jest.fn() });
const file = { buffer: Buffer.from("x") };

beforeEach(() => {
  jest.clearAllMocks();
  saved.length = 0;
  Product.exists.mockResolvedValue({ _id: PRODUCT });
});

describe("uploadAdvert", () => {
  it("defaults to a normal advert and never links a product", async () => {
    const r = res();
    await uploadAdvert(null, { file, body: { title: "Sale", product_id: PRODUCT } }, r);
    expect(r.status).toHaveBeenCalledWith(200);
    expect(saved[0]).toMatchObject({ type: "normal", product_id: null });
  });

  it("a promotion does not need a product", async () => {
    const r = res();
    await uploadAdvert(null, { file, body: { title: "Promo", type: "promotion" } }, r);
    expect(r.status).toHaveBeenCalledWith(200);
    expect(saved[0]).toMatchObject({ type: "promotion", product_id: null });
  });

  it("a promotion with an empty product_id saves with no product", async () => {
    const r = res();
    await uploadAdvert(
      null,
      { file, body: { title: "Promo", type: "promotion", product_id: "" } },
      r,
    );
    expect(r.status).toHaveBeenCalledWith(200);
    expect(saved[0]).toMatchObject({ type: "promotion", product_id: null });
  });

  it("saves a promotion with its product", async () => {
    const r = res();
    await uploadAdvert(
      null,
      { file, body: { title: "Promo", type: "promotion", product_id: PRODUCT } },
      r,
    );
    expect(r.status).toHaveBeenCalledWith(200);
    expect(saved[0]).toMatchObject({ type: "promotion", product_id: PRODUCT });
  });

  it("rejects an unknown type", async () => {
    const r = res();
    await uploadAdvert(null, { file, body: { title: "X", type: "banner" } }, r);
    expect(r.status).toHaveBeenCalledWith(400);
  });
});

describe("getAdverts filter", () => {
  const chain = () => ({
    sort: jest.fn().mockReturnThis(),
    populate: jest.fn().mockResolvedValue([]),
  });

  it.each([
    [undefined, {}],
    ["promotion", { type: "promotion" }],
    ["normal", { type: { $ne: "promotion" } }], // old adverts have no type
  ])("type=%s", async (type, expected) => {
    Advert.find.mockReturnValue(chain());
    await getAdverts({ query: { type } }, res());
    expect(Advert.find).toHaveBeenCalledWith(expected);
  });

  it("400s on a bad type", async () => {
    const r = res();
    await getAdverts({ query: { type: "x" } }, r);
    expect(r.status).toHaveBeenCalledWith(400);
  });
});

describe("editAdvert", () => {
  it("switching to promotion needs no product; switching to normal clears it", async () => {
    const doc = {
      type: "normal",
      product_id: null,
      title: "T",
      save: jest.fn(),
      populate: jest.fn().mockResolvedValue(),
    };
    Advert.findById.mockResolvedValue(doc);

    let r = res();
    await editAdvert({ params: { id: PRODUCT }, body: { type: "promotion" } }, r);
    expect(r.status).toHaveBeenCalledWith(200);
    expect(doc).toMatchObject({ type: "promotion", product_id: null });

    r = res();
    await editAdvert(
      { params: { id: PRODUCT }, body: { type: "promotion", product_id: PRODUCT } },
      r,
    );
    expect(doc).toMatchObject({ type: "promotion", product_id: PRODUCT });

    r = res();
    await editAdvert({ params: { id: PRODUCT }, body: { type: "normal" } }, r);
    expect(doc).toMatchObject({ type: "normal", product_id: null });
  });
});
