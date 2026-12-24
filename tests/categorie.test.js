jest.mock("../models/Categorie", () => ({
  find: jest.fn(),
  findOne: jest.fn(),
  findById: jest.fn(),
  exists: jest.fn(),
  create: jest.fn(),
  insertMany: jest.fn(),
  estimatedDocumentCount: jest.fn(),
}));
jest.mock("../models/Department", () => ({
  // Not migrated yet: no department filter is applied.
  findOne: jest.fn().mockResolvedValue(null),
  findById: jest.fn(),
}));
jest.mock("../models/Product", () => ({
  updateMany: jest.fn(),
  countDocuments: jest.fn(),
  find: jest.fn(),
}));

let Categorie;
let Product;

const mockRes = () => ({
  status: jest.fn().mockReturnThis(),
  send: jest.fn(),
});

const sortable = (docs) => ({ sort: jest.fn().mockResolvedValue(docs) });

describe("category controller", () => {
  let controller;

  beforeEach(() => {
    jest.resetModules(); // fresh seed state for every test
    Categorie = require("../models/Categorie");
    Product = require("../models/Product");
    Categorie.estimatedDocumentCount.mockResolvedValue(3);
    controller = require("../controllers/categorie.controller");
  });

  it("storefront only asks for categories the admin has not hidden", async () => {
    Categorie.find.mockReturnValue(
      sortable([
        { _id: "1", name: "Fruits", subcategories: [], isActive: true },
      ])
    );
    const res = mockRes();
    await controller.getCategories({ query: {} }, res, jest.fn());

    expect(Categorie.find).toHaveBeenCalledWith({ isActive: { $ne: false } });
    expect(res.send).toHaveBeenCalledWith({
      agriculturalCategories: [
        expect.objectContaining({ category: "Fruits", isActive: true }),
      ],
    });
  });

  it("admin list returns hidden categories too", async () => {
    Categorie.find.mockReturnValue(
      sortable([{ _id: "2", name: "Nuts", subcategories: [], isActive: false }])
    );
    const res = mockRes();
    await controller.getAllCategories({}, res, jest.fn());

    expect(Categorie.find).toHaveBeenCalledWith();
    expect(res.send.mock.calls[0][0].agriculturalCategories[0].isActive).toBe(
      false
    );
  });

  it("admin list can be scoped to one department", async () => {
    const Department = require("../models/Department");
    Department.findOne.mockResolvedValueOnce({ _id: "d1", slug: "pharmacy" });
    Categorie.find.mockReturnValue(sortable([]));
    const res = mockRes();

    await controller.getAllCategories(
      { query: { department: "pharmacy" } },
      res,
      jest.fn()
    );

    expect(Categorie.find).toHaveBeenCalledWith({ departmentId: "d1" });
  });

  it("imports the old hardcoded list once, when the collection is empty", async () => {
    Categorie.estimatedDocumentCount.mockResolvedValue(0);
    Categorie.insertMany.mockResolvedValue([]);
    Categorie.find.mockReturnValue(sortable([]));

    await controller.getCategories({ query: {} }, mockRes(), jest.fn());
    await controller.getCategories({ query: {} }, mockRes(), jest.fn());

    expect(Categorie.insertMany).toHaveBeenCalledTimes(1);
    const seeded = Categorie.insertMany.mock.calls[0][0];
    expect(seeded.map((c) => c.name)).toEqual(
      expect.arrayContaining(["Cereals", "Fruits", "Others"])
    );
  });

  it("rejects a duplicate category name", async () => {
    Categorie.exists.mockResolvedValue({ _id: "x" });
    const res = mockRes();
    await controller.addCategorie({ body: { name: "fruits" } }, res, jest.fn());

    expect(res.status).toHaveBeenCalledWith(409);
    expect(Categorie.create).not.toHaveBeenCalled();
  });

  it("creates a category with cleaned sub-categories", async () => {
    Categorie.exists.mockResolvedValue(null);
    Categorie.findOne.mockReturnValue({
      sort: jest.fn().mockResolvedValue({ sortOrder: 4 }),
    });
    Categorie.create.mockImplementation(async (d) => ({ _id: "n", ...d }));
    const res = mockRes();

    await controller.addCategorie(
      {
        body: {
          name: "  Snacks ",
          subcategories: [
            { name: "Chips", subsubcategories: ["Plantain", "plantain", " "] },
            { name: "chips" },
            { name: "" },
          ],
        },
      },
      res,
      jest.fn()
    );

    expect(Categorie.create).toHaveBeenCalledWith({
      name: "Snacks",
      subcategories: [{ name: "Chips", subsubcategories: ["Plantain"] }],
      isActive: true,
      sortOrder: 5,
    });
    expect(res.status).toHaveBeenCalledWith(201);
  });

  it("hides a category without touching products", async () => {
    const doc = {
      _id: "1",
      name: "Nuts",
      subcategories: [],
      isActive: true,
      save: jest.fn().mockResolvedValue(),
    };
    Categorie.findById.mockResolvedValue(doc);
    const res = mockRes();
    await controller.updateCategorie(
      { params: { id: "1" }, body: { isActive: false } },
      res,
      jest.fn()
    );

    expect(doc.isActive).toBe(false);
    expect(doc.save).toHaveBeenCalled();
    expect(Product.updateMany).not.toHaveBeenCalled();
  });

  it("renaming a category moves its products with it", async () => {
    const doc = {
      _id: "1",
      name: "Nuts",
      subcategories: [],
      save: jest.fn().mockResolvedValue(),
    };
    Categorie.findById.mockResolvedValue(doc);
    Categorie.exists.mockResolvedValue(null);
    await controller.updateCategorie(
      { params: { id: "1" }, body: { name: "Nuts & Seeds" } },
      mockRes(),
      jest.fn()
    );

    expect(Product.updateMany).toHaveBeenCalledWith(
      { product_cat: "Nuts" },
      { $set: { product_cat: "Nuts & Seeds" } }
    );
  });

  it("refuses to delete a category that still has products", async () => {
    Categorie.findById.mockResolvedValue({ _id: "1", name: "Nuts" });
    Product.countDocuments.mockResolvedValue(2);
    const res = mockRes();
    await controller.removeCategorie({ params: { id: "1" } }, res, jest.fn());

    expect(res.status).toHaveBeenCalledWith(409);
  });

  it("deletes an empty category", async () => {
    const doc = {
      _id: "1",
      name: "Nuts",
      subcategories: [],
      deleteOne: jest.fn().mockResolvedValue(),
    };
    Categorie.findById.mockResolvedValue(doc);
    Product.countDocuments.mockResolvedValue(0);
    const res = mockRes();
    await controller.removeCategorie({ params: { id: "1" } }, res, jest.fn());

    expect(doc.deleteOne).toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(200);
  });
});