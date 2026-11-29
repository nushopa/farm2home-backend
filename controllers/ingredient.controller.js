const mongoose = require("mongoose");
const IngredientList = require("../models/IngredientList");
const Product = require("../models/Product");
const Cart = require("../models/Cart");
const { runAssistant, AssistantError } = require("../lib/util/ingredientAssistant");
const { getStoreStatus, sendStoreClosed } = require("../lib/util/storeStatus");

const PRODUCT_FIELDS =
  "product_name product_price product_image product_total out_of_stock is_disabled";
const MAX_ITEMS = 50;
const MAX_QTY = 99;

const bad = (res, message, status = 400) => res.status(status).send({ message });
const validId = (id) => mongoose.isValidObjectId(id);

/** Shapes a (populated) list for the API: line totals, item count, estimate. */
function present(doc) {
  const list = typeof doc.toObject === "function" ? doc.toObject() : doc;
  let total = 0;
  const items = (list.items || []).map((item) => {
    const product = item.product_id && item.product_id._id ? item.product_id : null;
    const lineTotal = product ? Number(product.product_price) * item.quantity : 0;
    total += lineTotal;
    return {
      product_id: product ? product._id : item.product_id,
      product,
      quantity: item.quantity,
      line_total: lineTotal,
      // Product was deleted after being added to the list.
      unavailable: !product,
    };
  });
  return {
    _id: list._id,
    name: list.name,
    description: list.description || "",
    is_active: list.is_active,
    items,
    item_count: items.length,
    estimated_total: total,
    createdAt: list.createdAt,
    updatedAt: list.updatedAt,
  };
}

const findPopulated = (filter) =>
  IngredientList.find(filter)
    .sort({ createdAt: -1 })
    .populate("items.product_id", PRODUCT_FIELDS);

const getPopulated = (id) =>
  IngredientList.findById(id).populate("items.product_id", PRODUCT_FIELDS);

/**
 * Validates an items payload: [{ product_id, quantity }].
 * Returns { items } or { error }.
 */
async function parseItems(raw) {
  if (!Array.isArray(raw)) return { error: "items must be a list." };
  if (raw.length > MAX_ITEMS) {
    return { error: `A list can have at most ${MAX_ITEMS} items.` };
  }
  const seen = new Set();
  const items = [];
  for (const entry of raw) {
    const id = String(entry?.product_id ?? "");
    const quantity = Number(entry?.quantity ?? 1);
    if (!validId(id)) return { error: "One of the products is invalid." };
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QTY) {
      return { error: `Quantity must be a whole number from 1 to ${MAX_QTY}.` };
    }
    if (seen.has(id)) return { error: "A product can only be in a list once." };
    seen.add(id);
    items.push({ product_id: id, quantity });
  }
  if (items.length) {
    const found = await Product.countDocuments({
      _id: { $in: items.map((i) => i.product_id) },
    });
    if (found !== items.length) {
      return { error: "One or more selected products no longer exist." };
    }
  }
  return { items };
}

// ------------------------------- public ---------------------------------

module.exports.listActive = async (req, res, next) => {
  try {
    const lists = await findPopulated({ is_active: true });
    return res.status(200).send({ lists: lists.map(present) });
  } catch (error) {
    next(error);
  }
};

module.exports.getActive = async (req, res, next) => {
  try {
    if (!validId(req.params.id)) return bad(res, "Ingredient list not found", 404);
    const list = await getPopulated(req.params.id);
    if (!list || !list.is_active) return bad(res, "Ingredient list not found", 404);
    return res.status(200).send({ list: present(list) });
  } catch (error) {
    next(error);
  }
};

// ------------------------------- admin ----------------------------------

module.exports.adminList = async (req, res, next) => {
  try {
    const lists = await findPopulated({});
    return res.status(200).send({ lists: lists.map(present) });
  } catch (error) {
    next(error);
  }
};

module.exports.adminGet = async (req, res, next) => {
  try {
    if (!validId(req.params.id)) return bad(res, "Ingredient list not found", 404);
    const list = await getPopulated(req.params.id);
    if (!list) return bad(res, "Ingredient list not found", 404);
    return res.status(200).send({ list: present(list) });
  } catch (error) {
    next(error);
  }
};

module.exports.create = async (req, res, next) => {
  try {
    const { name, description, is_active, items } = req.body;
    if (!name || !String(name).trim()) return bad(res, "A list name is required.");

    // A list is built from products we already sell, so it needs at least one.
    const parsed = await parseItems(items ?? []);
    if (parsed.error) return bad(res, parsed.error);
    if (parsed.items.length === 0) {
      return bad(res, "Add at least one product from the store to this list.");
    }

    const created = await IngredientList.create({
      name: String(name).trim(),
      description: typeof description === "string" ? description.trim() : "",
      is_active: is_active === undefined ? true : Boolean(is_active),
      items: parsed.items,
      created_by: req.userId,
    });
    const list = await getPopulated(created._id);
    return res.status(201).send({ message: "Ingredient list created.", list: present(list) });
  } catch (error) {
    next(error);
  }
};

// Edit the list's details. `items`, when sent, replaces the whole item list.
module.exports.update = async (req, res, next) => {
  try {
    if (!validId(req.params.id)) return bad(res, "Ingredient list not found", 404);
    const list = await IngredientList.findById(req.params.id);
    if (!list) return bad(res, "Ingredient list not found", 404);

    const { name, description, is_active, items } = req.body;
    if (name !== undefined) {
      if (!String(name).trim()) return bad(res, "A list name is required.");
      list.name = String(name).trim();
    }
    if (description !== undefined) list.description = String(description).trim();
    if (is_active !== undefined) list.is_active = Boolean(is_active);
    if (items !== undefined) {
      const parsed = await parseItems(items);
      if (parsed.error) return bad(res, parsed.error);
      list.items = parsed.items;
    }
    await list.save();

    const populated = await getPopulated(list._id);
    return res.status(200).send({ message: "Ingredient list updated.", list: present(populated) });
  } catch (error) {
    next(error);
  }
};

module.exports.addItem = async (req, res, next) => {
  try {
    if (!validId(req.params.id)) return bad(res, "Ingredient list not found", 404);
    const list = await IngredientList.findById(req.params.id);
    if (!list) return bad(res, "Ingredient list not found", 404);

    const parsed = await parseItems([{ product_id: req.body.product_id, quantity: req.body.quantity ?? 1 }]);
    if (parsed.error) return bad(res, parsed.error);
    const [item] = parsed.items;

    if (list.items.some((i) => String(i.product_id) === item.product_id)) {
      return bad(res, "That product is already in this list.", 409);
    }
    if (list.items.length >= MAX_ITEMS) {
      return bad(res, `A list can have at most ${MAX_ITEMS} items.`);
    }
    list.items.push(item);
    await list.save();

    const populated = await getPopulated(list._id);
    return res.status(200).send({ message: "Item added to the list.", list: present(populated) });
  } catch (error) {
    next(error);
  }
};

module.exports.updateItem = async (req, res, next) => {
  try {
    const { id, productId } = req.params;
    if (!validId(id) || !validId(productId)) return bad(res, "Item not found", 404);
    const quantity = Number(req.body.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QTY) {
      return bad(res, `Quantity must be a whole number from 1 to ${MAX_QTY}.`);
    }

    const list = await IngredientList.findById(id);
    if (!list) return bad(res, "Ingredient list not found", 404);
    const item = list.items.find((i) => String(i.product_id) === productId);
    if (!item) return bad(res, "That product is not in this list.", 404);

    item.quantity = quantity;
    await list.save();

    const populated = await getPopulated(list._id);
    return res.status(200).send({ message: "Quantity updated.", list: present(populated) });
  } catch (error) {
    next(error);
  }
};

module.exports.removeItem = async (req, res, next) => {
  try {
    const { id, productId } = req.params;
    if (!validId(id) || !validId(productId)) return bad(res, "Item not found", 404);

    const list = await IngredientList.findById(id);
    if (!list) return bad(res, "Ingredient list not found", 404);
    if (!list.items.some((i) => String(i.product_id) === productId)) {
      return bad(res, "That product is not in this list.", 404);
    }
    list.items = list.items.filter((i) => String(i.product_id) !== productId);
    await list.save();

    const populated = await getPopulated(list._id);
    return res.status(200).send({ message: "Item removed from the list.", list: present(populated) });
  } catch (error) {
    next(error);
  }
};

module.exports.remove = async (req, res, next) => {
  try {
    if (!validId(req.params.id)) return bad(res, "Ingredient list not found", 404);
    const deleted = await IngredientList.findByIdAndDelete(req.params.id);
    if (!deleted) return bad(res, "Ingredient list not found", 404);
    return res.status(200).send({ message: "Ingredient list deleted." });
  } catch (error) {
    next(error);
  }
};

// ----------------------------- customers --------------------------------

/**
 * Puts items in a customer's cart. Items already in the cart get the new
 * quantity added on top (capped at what is in stock). Anything that can't be
 * ordered is skipped and reported, so the customer can still adjust everything
 * in the normal cart afterwards.
 * `entries` is [{ product (a Product doc or null), quantity }].
 */
async function addEntriesToCart(customerId, entries) {
  const added = [];
  const skipped = [];

  for (const item of entries) {
    const product = item.product && item.product._id ? item.product : null;
    if (!product) {
      skipped.push({ name: "A removed product", reason: "no longer available" });
      continue;
    }
    const name = product.product_name;
    if (product.is_disabled) {
      skipped.push({ product_id: product._id, name, reason: "currently unavailable" });
      continue;
    }
    if (product.out_of_stock || !(product.product_total > 0)) {
      skipped.push({ product_id: product._id, name, reason: "out of stock" });
      continue;
    }

    const existing = await Cart.findOne({ customer_id: customerId, product_id: product._id });
    const current = existing ? existing.product_quatity || 0 : 0;
    const target = Math.min(current + item.quantity, product.product_total);

    if (existing) {
      if (target <= current) {
        skipped.push({ product_id: product._id, name, reason: "already at the maximum available" });
        continue;
      }
      existing.product_quatity = target;
      await existing.save();
    } else {
      await Cart.create({
        customer_id: customerId,
        product_id: product._id,
        product_quatity: target,
      });
    }
    added.push({ product_id: product._id, name, quantity_added: target - current });
  }
  return { added, skipped };
}

/** Shared reply for "Continue" (saved lists and assistant lists alike). */
async function sendCartResult(res, customerId, { added, skipped }) {
  if (added.length === 0) {
    return res.status(409).send({
      message: "None of the items in this list can be added right now.",
      added,
      skipped,
    });
  }
  const cart = await Cart.find({ customer_id: customerId }).populate("product_id");
  return res.status(200).send({
    message:
      skipped.length > 0
        ? `Added ${added.length} item(s). ${skipped.length} could not be added.`
        : `Added ${added.length} item(s) to your cart.`,
    added,
    skipped,
    cart,
  });
}

/** "Continue" on an admin-built list: puts the whole list in the cart. */
module.exports.addToCart = async (req, res, next) => {
  try {
    const customerId = req.userId;
    if (!validId(req.params.id)) return bad(res, "Ingredient list not found", 404);

    const store = await getStoreStatus();
    if (!store.is_open) return sendStoreClosed(res, store.message);

    const list = await getPopulated(req.params.id);
    if (!list || !list.is_active) return bad(res, "Ingredient list not found", 404);

    const entries = list.items.map((i) => ({ product: i.product_id, quantity: i.quantity }));
    const result = await addEntriesToCart(customerId, entries);
    return sendCartResult(res, customerId, result);
  } catch (error) {
    next(error);
  }
};

/**
 * "Continue" on a list the cooking assistant suggested. Nothing is saved as a
 * list: the items go straight into the cart. Products are looked up again here
 * so prices and stock are always the live ones.
 */
module.exports.assistantAddToCart = async (req, res, next) => {
  try {
    const customerId = req.userId;
    const store = await getStoreStatus();
    if (!store.is_open) return sendStoreClosed(res, store.message);

    const parsed = await parseItems(req.body?.items);
    if (parsed.error) return bad(res, parsed.error);
    if (parsed.items.length === 0) return bad(res, "There is nothing to add.");

    const products = await Product.find({ _id: { $in: parsed.items.map((i) => i.product_id) } });
    const byId = new Map(products.map((p) => [String(p._id), p]));
    const entries = parsed.items.map((i) => ({
      product: byId.get(String(i.product_id)) || null,
      quantity: i.quantity,
    }));
    const result = await addEntriesToCart(customerId, entries);
    return sendCartResult(res, customerId, result);
  } catch (error) {
    next(error);
  }
};

/** Chat with the cooking assistant. Body: { messages: [{ role, content }] }. */
module.exports.assistant = async (req, res, next) => {
  try {
    const out = await runAssistant(req.body?.messages);
    return res.status(200).send(out);
  } catch (error) {
    if (error instanceof AssistantError) return bad(res, error.message, error.status);
    next(error);
  }
};
