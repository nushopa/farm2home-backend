const Categorie = require("../models/Categorie");
const Product = require("../models/Product");
const categoryData = require("../data/category");
const { resolveDepartment } = require("../lib/department");

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const cleanName = (value) => (typeof value === "string" ? value.trim() : "");

// Trims, drops blanks and removes case-insensitive duplicates.
function uniqueStrings(values) {
  const seen = new Set();
  const out = [];
  for (const value of Array.isArray(values) ? values : []) {
    const name = cleanName(value);
    const key = name.toLowerCase();
    if (name && !seen.has(key)) {
      seen.add(key);
      out.push(name);
    }
  }
  return out;
}

// Accepts [{ name, subsubcategories: [] }] and returns a clean copy.
function normalizeSubcategories(input) {
  const seen = new Set();
  const out = [];
  for (const sub of Array.isArray(input) ? input : []) {
    const name = cleanName(typeof sub === "string" ? sub : sub?.name);
    const key = name.toLowerCase();
    if (!name || seen.has(key)) continue;
    seen.add(key);
    out.push({
      name,
      subsubcategories: uniqueStrings(
        typeof sub === "string" ? [] : sub.subsubcategories,
      ),
    });
  }
  return out;
}

// Shape the storefront and admin apps already consume.
function toApi(doc) {
  return {
    _id: doc._id,
    category: doc.name,
    subcategories: (doc.subcategories || []).map((s) => ({
      name: s.name,
      subsubcategories: s.subsubcategories || [],
    })),
    isActive: doc.isActive !== false,
    departmentId: doc.departmentId || null,
    imageUrl: doc.imageUrl || null,
    sortOrder: doc.sortOrder || 0,
  };
}

const SORT = { sortOrder: 1, createdAt: 1 };

let seedPromise = null;
function ensureSeeded() {
  if (!seedPromise) {
    seedPromise = (async () => {
      if ((await Categorie.estimatedDocumentCount()) > 0) return;
      const docs = categoryData.agriculturalCategories.map((c, index) => ({
        name: c.category,
        subcategories: normalizeSubcategories(c.subcategories),
        isActive: true,
        sortOrder: index,
      }));
      try {
        await Categorie.insertMany(docs, { ordered: false });
      } catch (error) {
        // Another instance seeded at the same moment: that's fine.
        if (error?.code !== 11000 && !error?.writeErrors) throw error;
      }
    })().catch((error) => {
      seedPromise = null; // retry on the next request
      throw error;
    });
  }
  return seedPromise;
}

// Names only need to be unique inside one department.
async function nameTaken(name, exceptId, scope = {}) {
  const filter = { ...scope, name: new RegExp(`^${escapeRegex(name)}$`, "i") };
  if (exceptId) filter._id = { $ne: exceptId };
  return Boolean(await Categorie.exists(filter));
}

/* ------------------------------------------------------------------ */
/* Public                                                              */
/* ------------------------------------------------------------------ */

// Storefront: only the categories the admin has switched on.
module.exports.getCategories = async (req, res, next) => {
  try {
    await ensureSeeded();
    const { filter } = await resolveDepartment(req.query?.department);
    const docs = await Categorie.find({ ...filter, isActive: { $ne: false } }).sort(SORT);
    res.status(200).send({ agriculturalCategories: docs.map(toApi) });
  } catch (error) {
    if (error.status === 404) return res.status(404).send({ message: error.message });
    next(error);
  }
};

/* ------------------------------------------------------------------ */
/* Admin                                                               */
/* ------------------------------------------------------------------ */

// Every category, including hidden ones. Pass ?department=<slug> to scope it.
module.exports.getAllCategories = async (req, res, next) => {
  try {
    await ensureSeeded();
    const scope = req.query?.department
      ? (await resolveDepartment(req.query.department, { admin: true })).filter
      : {};
    const docs = await (scope.departmentId
      ? Categorie.find(scope)
      : Categorie.find()
    ).sort(SORT);
    res.status(200).send({ agriculturalCategories: docs.map(toApi) });
  } catch (error) {
    if (error.status === 404) return res.status(404).send({ message: error.message });
    next(error);
  }
};

module.exports.addCategorie = async (req, res, next) => {
  try {
    await ensureSeeded();
    // `cat` is the field name the original endpoint used.
    const name = cleanName(req.body.name ?? req.body.cat);
    if (!name) {
      return res.status(422).send({ message: "A category name is required." });
    }
    const { filter: scope } = await resolveDepartment(req.body.department, { admin: true });
    if (await nameTaken(name, undefined, scope)) {
      return res
        .status(409)
        .send({ message: `The category "${name}" already exists.` });
    }

    const last = await Categorie.findOne().sort({ sortOrder: -1 });
    const data = await Categorie.create({
      ...scope,
      name,
      subcategories: normalizeSubcategories(req.body.subcategories),
      isActive: req.body.isActive !== false,
      sortOrder: (last?.sortOrder ?? -1) + 1,
    });
    res.status(201).send({ data: toApi(data) });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).send({ message: "That category already exists." });
    }
    if (error.status === 404) return res.status(404).send({ message: error.message });
    next(error);
  }
};

module.exports.updateCategorie = async (req, res, next) => {
  try {
    const { id } = req.params;
    const category = await Categorie.findById(id);
    if (!category) {
      return res.status(404).send({ message: "Category not found." });
    }

    const previousName = category.name;

    if (req.body.name !== undefined) {
      const name = cleanName(req.body.name);
      if (!name) {
        return res
          .status(422)
          .send({ message: "A category name is required." });
      }
      const scope = category.departmentId ? { departmentId: category.departmentId } : {};
      if (await nameTaken(name, category._id, scope)) {
        return res
          .status(409)
          .send({ message: `The category "${name}" already exists.` });
      }
      category.name = name;
    }
    if (req.body.subcategories !== undefined) {
      category.subcategories = normalizeSubcategories(req.body.subcategories);
    }
    if (typeof req.body.isActive === "boolean") {
      category.isActive = req.body.isActive;
    }
    if (Number.isFinite(req.body.sortOrder)) {
      category.sortOrder = req.body.sortOrder;
    }

    await category.save();

    // Products reference their category by name, so keep them in step.
    if (category.name !== previousName) {
      await Product.updateMany(
        {
          product_cat: previousName,
          ...(category.departmentId ? { departmentId: category.departmentId } : {}),
        },
        { $set: { product_cat: category.name } },
      );
    }

    res.status(200).send({ data: toApi(category) });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).send({ message: "That category already exists." });
    }
    next(error);
  }
};

// Admin-only: saves the order categories appear in for customers. Accepts the
// full ordered id list for a department; any omitted categories keep their
// relative order after the supplied ones.
module.exports.reorderCategories = async (req, res, next) => {
  try {
    await ensureSeeded();
    const rawIds = req.body?.ids;
    const ids = Array.isArray(rawIds) ? rawIds.map((id) => String(id)) : null;
    if (!ids || ids.length === 0) {
      return res.status(422).send({ message: "Category ids are required." });
    }
    if (new Set(ids).size !== ids.length) {
      return res.status(422).send({ message: "Category ids must be unique." });
    }
    if (ids.some((id) => !/^[0-9a-fA-F]{24}$/.test(id))) {
      return res.status(422).send({ message: "One or more category ids are invalid." });
    }

    const departmentSlug = req.query?.department || req.body?.department;
    const { filter: scope } = departmentSlug
      ? await resolveDepartment(departmentSlug, { admin: true })
      : { filter: {} };
    const docs = await Categorie.find(scope).sort(SORT);
    const byId = new Map(docs.map((doc) => [String(doc._id), doc]));
    if (ids.some((id) => !byId.has(id))) {
      return res.status(422).send({
        message: "One or more categories do not belong to this department.",
      });
    }

    const supplied = new Set(ids);
    const ordered = [
      ...ids.map((id) => byId.get(id)),
      ...docs.filter((doc) => !supplied.has(String(doc._id))),
    ];

    await Categorie.bulkWrite(
      ordered.map((doc, index) => ({
        updateOne: {
          filter: { _id: doc._id },
          update: { $set: { sortOrder: index } },
        },
      })),
    );

    res.status(200).send({
      agriculturalCategories: ordered.map((doc, index) =>
        toApi({
          ...(typeof doc.toObject === "function" ? doc.toObject() : doc),
          sortOrder: index,
        }),
      ),
    });
  } catch (error) {
    if (error.status === 404) return res.status(404).send({ message: error.message });
    next(error);
  }
};

module.exports.removeCategorie = async (req, res, next) => {
  try {
    // Supports DELETE /delete/:id and the original DELETE /delete { id }.
    const id = req.params.id || req.body?.id;
    if (!id) {
      return res.status(422).send({ message: "A category id is required." });
    }
    const category = await Categorie.findById(id);
    if (!category) {
      return res.status(404).send({ message: "Category not found." });
    }

    const inUse = await Product.countDocuments({
      product_cat: category.name,
      ...(category.departmentId ? { departmentId: category.departmentId } : {}),
    });
    if (inUse > 0) {
      return res.status(409).send({
        message:
          `${inUse} product${inUse === 1 ? " is" : "s are"} still in "${category.name}". ` +
          "Move them to another category first, or hide this category instead.",
      });
    }

    await category.deleteOne();
    res.status(200).send({ data: toApi(category) });
  } catch (error) {
    next(error);
  }
};

/* ------------------------------------------------------------------ */
/* Products by category                                                */
/* ------------------------------------------------------------------ */

module.exports.getByQuery = async (req, res, next) => {
  try {
    const { cat, subcat, subsubcat } = req.query;
    if (!cat) {
      return res.status(422).send({ error: "A category is required" });
    }

    const category = await Categorie.findOne({
      name: new RegExp(`^${escapeRegex(String(cat))}$`, "i"),
      isActive: { $ne: false },
    });
    if (!category) {
      return res.status(404).send({ error: "Category not found" });
    }

    const filter = { product_cat: category.name };

    if (subcat) {
      const subcategory = category.subcategories.find(
        (item) => item.name.toLowerCase() === String(subcat).toLowerCase(),
      );
      if (!subcategory) {
        return res.status(404).send({ error: "Subcategory not found" });
      }
      filter.product_sub_cat = subcategory.name;

      if (subsubcat) {
        const subsubcategory = subcategory.subsubcategories.find(
          (item) => item.toLowerCase() === String(subsubcat).toLowerCase(),
        );
        if (!subsubcategory) {
          return res.status(404).send({ error: "Subsubcategory not found" });
        }
        filter.product_sub_sub_cat = subsubcategory;
      }
    }

    return res.status(200).send(await Product.find(filter));
  } catch (error) {
    next(error);
  }
};