const axios = require("axios");
const mongoose = require("mongoose");
const Product = require("../../models/Product");
const Department = require("../../models/Department");
const Categorie = require("../../models/Categorie");

/**
 * "What are you cooking?" assistant (Google Gemini).
 *
 * The model never sees or invents products on its own: it can only look them
 * up in our catalogue with `search_products`, and it ends the turn by calling
 * `propose_list` with product ids it was given. Every proposed id is then
 * re-checked against the database before anything reaches the customer, so
 * a hallucinated id or an out-of-stock item can never end up in a proposal.
 */

const API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const DEFAULT_MODEL = "gemini-3.5-flash-lite";
const DEFAULT_FALLBACKS = "gemini-3.7-flash,gemini-3.8-flash";
const REQUEST_TIMEOUT_MS = 15000; // per request; healthy replies take a few seconds
const ATTEMPTS_PER_MODEL = 2;
const TOTAL_BUDGET_MS = 45000; // across every retry/fallback of one model call
const MAX_TURNS = 6; // model <-> tool round trips per customer message
const MAX_HISTORY = 12; // messages kept from the conversation
const MAX_MESSAGE_CHARS = 1000;
const MAX_PROPOSAL_ITEMS = 30;
const MAX_QTY = 99;
const SEARCH_LIMIT = 6;
const MAX_QUERIES = 10;

const PRODUCT_FIELDS =
  "product_name product_price product_image product_total product_cat product_sub_cat product_brand_name departmentId out_of_stock is_disabled";

const SYSTEM_PROMPT = `You are Nushopa's shopping and cooking assistant. Nushopa is an online grocery and fresh-food market in Nigeria with several departments (listed below when available).

You help in two ways:
A) Cooking and shopping: when a customer tells you what they want to cook (or asks for ideas), work out the ingredients and put together a shopping list using ONLY products that Nushopa actually sells.
   1. Decide which ingredients the dish needs for the number of people. If the customer gave no number of servings, assume 4 and say so.
   2. Call search_products (you can pass several queries at once) to find each ingredient in our store. Search with simple common names such as "tomato", "palm oil" or "rice".
   3. Build the list from the search results only. Use the exact product ids you were given. Never invent an id or a product.
   4. Call propose_list ONCE with the final list. Quantities are whole numbers of the product as it is sold (for example 2 packs of rice), between 1 and ${MAX_QTY}.
   5. If an important ingredient cannot be found, still propose what we do have and tell the customer plainly which items we could not find.
B) Questions about Nushopa's departments: customers can ask about ANY department available in the store — which departments exist, what categories or products a department carries, what is in stock, prices, or how an item is sold. Use the department list below to answer directly, and call search_products (with the department argument) to look up products in a department. If a department does not carry what they ask for, say so plainly and tell them what it does have.

Style: warm, brief and practical, in plain text with no markdown. Keep "message" to 2-4 short sentences. If a cooking request is too vague to act on (for example just "food"), ask ONE short question instead of searching. If the request is completely unrelated to Nushopa, cooking or shopping, politely say you can only help with cooking, shopping, and questions about Nushopa's departments. Prices are in Naira (₦). Never claim to have added anything to the cart: the customer does that themselves by pressing Continue.`;

// Gemini "function declarations". Limits (max items, quantity range) are
// enforced on the server, not here, so the schema stays simple.
const TOOLS = [
  {
    functionDeclarations: [
      {
        name: "search_products",
        description:
          "Search Nushopa's in-stock products by name, brand or category. Returns up to 6 matches per query, with each product's department. Pass department to search only inside one department.",
        parameters: {
          type: "object",
          properties: {
            queries: {
              type: "array",
              items: { type: "string" },
              description: 'Ingredient or product search terms, e.g. ["rice", "palm oil"].',
            },
            department: {
              type: "string",
              description:
                'Optional department slug or name to search inside, e.g. "pharmacy". Omit to search every department.',
            },
          },
          required: ["queries"],
        },
      },
      {
        name: "propose_list",
        description:
          "Give the customer the final ingredient list. Call this once, after searching. Only use product ids returned by search_products.",
        parameters: {
          type: "object",
          properties: {
            title: {
              type: "string",
              description: 'Short name of the list, e.g. "Jollof rice for 4".',
            },
            message: {
              type: "string",
              description:
                "A short friendly note to the customer, including anything we could not find.",
            },
            items: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  product_id: { type: "string" },
                  quantity: { type: "integer" },
                },
                required: ["product_id", "quantity"],
              },
            },
          },
          required: ["title", "message", "items"],
        },
      },
    ],
  },
];

class AssistantError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A product a customer can actually order right now. */
const isOrderable = (p) =>
  p && !p.is_disabled && !p.out_of_stock && Number(p.product_total) > 0;

/**
 * Clean the conversation sent by the browser: keep only plain user/assistant
 * text, cap its size, and make sure it starts and ends with the customer.
 */
function sanitizeMessages(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const m of raw.slice(-MAX_HISTORY)) {
    if (!m || (m.role !== "user" && m.role !== "assistant")) continue;
    const content =
      typeof m.content === "string" ? m.content.trim().slice(0, MAX_MESSAGE_CHARS) : "";
    if (!content) continue;
    out.push({ role: m.role, content });
  }
  while (out.length && out[0].role !== "user") out.shift();
  while (out.length && out[out.length - 1].role !== "user") out.pop();
  return out;
}

async function loadStoreDepartments() {
  try {
    const departments = await Department.find({ status: "live" })
      .sort({ sortOrder: 1 })
      .select("name slug")
      .lean();
    if (!Array.isArray(departments) || departments.length === 0) {
      return { departments: [], categories: [] };
    }
    const categories = await Categorie.find({
      departmentId: { $in: departments.map((d) => d._id) },
      isActive: { $ne: false },
    })
      .sort({ sortOrder: 1, createdAt: 1 })
      .select("name departmentId")
      .lean();
    return {
      departments,
      categories: Array.isArray(categories) ? categories : [],
    };
  } catch (error) {
    // The assistant still works for cooking questions without the list.
    console.error("Assistant: could not load departments:", error.message);
    return { departments: [], categories: [] };
  }
}

/** Adds the live departments and their categories to the system prompt. */
function systemPromptWithDepartments({ departments, categories }) {
  if (!departments.length) return SYSTEM_PROMPT;
  const lines = departments.map((department) => {
    const names = categories
      .filter((c) => String(c.departmentId) === String(department._id))
      .map((c) => c.name);
    return `- ${department.name} (slug: ${department.slug})${
      names.length ? ` — categories: ${names.join(", ")}` : ""
    }`;
  });
  return `${SYSTEM_PROMPT}\n\nDepartments currently available in the Nushopa store:\n${lines.join(
    "\n",
  )}`;
}

// {"slug"|"name"} -> live department, used to scope product searches.
function matchDepartment(value, departments) {
  const wanted = String(value || "").trim().toLowerCase();
  if (!wanted) return null;
  return (
    departments.find(
      (d) => String(d.slug).toLowerCase() === wanted || String(d.name).toLowerCase() === wanted,
    ) || null
  );
}

async function searchProducts(queries, options = {}) {
  const results = {};
  const list = (Array.isArray(queries) ? queries : [])
    .map((q) => String(q || "").trim().slice(0, 60))
    .filter(Boolean)
    .slice(0, MAX_QUERIES);
  const departments = Array.isArray(options.departments) ? options.departments : [];
  const deptById = new Map(departments.map((d) => [String(d._id), d]));
  const scopeDepartment = matchDepartment(options.department, departments);

  for (const query of list) {
    // Every word must appear somewhere in the name, brand or category.
    const tokens = query.split(/\s+/).filter(Boolean);
    const filter = {
      is_disabled: { $ne: true },
      out_of_stock: { $ne: true },
      product_total: { $gt: 0 },
      $and: tokens.map((t) => {
        const rx = new RegExp(escapeRegex(t), "i");
        return {
          $or: [
            { product_name: rx },
            { product_brand_name: rx },
            { product_cat: rx },
            { product_sub_cat: rx },
          ],
        };
      }),
    };
    // Asked for a department that does not exist: nothing to show.
    if (options.department && !scopeDepartment) {
      results[query] = [];
      continue;
    }
    if (scopeDepartment) filter.departmentId = scopeDepartment._id;

    const found = await Product.find(filter)
      .select(PRODUCT_FIELDS)
      .limit(SEARCH_LIMIT)
      .lean();
    results[query] = found.map((p) => {
      const department = deptById.get(String(p.departmentId));
      return {
        product_id: String(p._id),
        name: p.product_name,
        price: p.product_price,
        category: p.product_cat,
        in_stock: p.product_total,
        ...(department ? { department: department.name } : {}),
      };
    });
  }
  return results;
}

/**
 * Turns the model's proposed items into what the storefront shows, dropping
 * anything that is not a real, orderable product.
 */
async function buildProposal(input) {
  const wanted = new Map(); // product id -> quantity, de-duplicated
  for (const entry of Array.isArray(input?.items) ? input.items : []) {
    const id = String(entry?.product_id ?? "");
    if (!mongoose.isValidObjectId(id) || wanted.has(id)) continue;
    const qty = Math.round(Number(entry?.quantity));
    wanted.set(id, Math.min(Math.max(Number.isFinite(qty) ? qty : 1, 1), MAX_QTY));
    if (wanted.size >= MAX_PROPOSAL_ITEMS) break;
  }
  if (wanted.size === 0) return null;

  const products = await Product.find({ _id: { $in: [...wanted.keys()] } })
    .select(PRODUCT_FIELDS)
    .lean();

  const items = [];
  for (const p of products) {
    if (!isOrderable(p)) continue;
    const quantity = Math.min(wanted.get(String(p._id)), Number(p.product_total));
    items.push({
      product_id: String(p._id),
      name: p.product_name,
      image: p.product_image,
      price: p.product_price,
      quantity,
      line_total: Number(p.product_price) * quantity,
    });
  }
  if (items.length === 0) return null;

  return {
    title: String(input.title || "Your ingredient list").trim().slice(0, 100),
    items,
    estimated_total: items.reduce((sum, i) => sum + i.line_total, 0),
  };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Errors that are about Google's capacity or the network, not about our
// request. These are worth retrying and falling back on; 400/401/403/429 are not.
const isTransient = (err) => {
  const status = err.response?.status;
  if (status) return [500, 502, 503, 504].includes(status);
  return ["ECONNABORTED", "ETIMEDOUT", "ECONNRESET", "EAI_AGAIN"].includes(err.code);
};

// Timeouts mean the model is too slow right now; retrying the same model just
// doubles the wait, so move on. A 404 means the model is retired or not
// available to the key, and a 400 can be a setting this model rejects. In all
// of these the next model in the chain may well work.
const isTimeout = (err) =>
  !err.response && ["ECONNABORTED", "ETIMEDOUT"].includes(err.code);
const isModelProblem = (err) => [400, 404].includes(err.response?.status);

/** Models to try, in order: the configured one first, then fallbacks. */
function modelChain() {
  const primary = process.env.GEMINI_MODEL || DEFAULT_MODEL;
  const fallbacks = (process.env.GEMINI_FALLBACK_MODELS ?? DEFAULT_FALLBACKS)
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
  return [...new Set([primary, ...fallbacks])];
}

function generationConfig() {
  // Thinking tokens count against maxOutputTokens, so leave generous headroom.
  const config = { maxOutputTokens: 2048, temperature: 0.4 };
  // Optional: set GEMINI_THINKING_LEVEL=low (or minimal) on Render to make
  // reasoning models answer faster. Off by default because not every model
  // accepts the setting.
  if (process.env.GEMINI_THINKING_LEVEL) {
    config.thinkingConfig = { thinkingLevel: process.env.GEMINI_THINKING_LEVEL };
  }
  return config;
}

async function callModel(contents, systemPrompt = SYSTEM_PROMPT) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new AssistantError("The cooking assistant isn't set up yet.", 503);
  }

  const deadline = Date.now() + TOTAL_BUDGET_MS;
  const retryDelay = Number(process.env.GEMINI_RETRY_DELAY_MS ?? 800);
  let lastErr;

  for (const model of modelChain()) {
    for (let attempt = 1; attempt <= ATTEMPTS_PER_MODEL; attempt += 1) {
      if (Date.now() >= deadline) break;
      try {
        const { data } = await axios.post(
          `${API_BASE}/${encodeURIComponent(model)}:generateContent`,
          {
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents,
            tools: TOOLS,
            generationConfig: generationConfig(),
          },
          {
            // The key goes in a header, never in the URL, so it can't end up in logs.
            headers: { "x-goog-api-key": apiKey, "content-type": "application/json" },
            timeout: REQUEST_TIMEOUT_MS,
          },
        );
        return data;
      } catch (err) {
        lastErr = err;
        console.error(
          `Ingredient assistant API error [${model}, attempt ${attempt}]:`,
          err.response?.status,
          err.response?.data?.error?.message || err.message,
        );
        if (isModelProblem(err) || isTimeout(err)) break; // try the next model
        if (!isTransient(err)) {
          // Not worth retrying (bad request, quota, auth...). Fail now.
          return failWith(err);
        }
        if (attempt < ATTEMPTS_PER_MODEL) {
          await sleep(retryDelay * attempt + Math.random() * 300);
        }
      }
    }
    // This model is overloaded or too slow: move on to the next one.
  }
  return failWith(lastErr || new Error("no model available"));
}

function failWith(err) {
  if (err.response?.status === 429) {
    // Free tiers have per-minute and per-day caps.
    throw new AssistantError(
      "The assistant is very busy right now. Please try again in a minute.",
      429,
    );
  }
  throw new AssistantError("The cooking assistant is unavailable right now. Please try again.");
}

/** The model's visible text (hidden "thought" parts are skipped). */
const textOf = (parts) =>
  (parts || [])
    .filter((p) => typeof p.text === "string" && !p.thought)
    .map((p) => p.text)
    .join("\n")
    .trim();

/**
 * Runs one customer turn. Returns { reply, proposal } where proposal is null
 * unless the assistant produced an ingredient list.
 */
async function runAssistant(rawMessages) {
  const history = sanitizeMessages(rawMessages);
  if (history.length === 0) {
    throw new AssistantError("Ask me about cooking or any of our departments.", 400);
  }

  const store = await loadStoreDepartments();
  const systemPrompt = systemPromptWithDepartments(store);

  const contents = history.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.content }],
  }));

  for (let turn = 0; turn < MAX_TURNS; turn += 1) {
    const data = await callModel(contents, systemPrompt);
    const content = data.candidates?.[0]?.content;
    const parts = content?.parts || [];
    const calls = parts.filter((p) => p.functionCall);

    if (calls.length === 0) {
      return {
        reply:
          textOf(parts) ||
          "Sorry, I couldn't come up with anything. Could you ask that another way?",
        proposal: null,
      };
    }

    const propose = calls.find((p) => p.functionCall.name === "propose_list");
    if (propose) {
      const args = propose.functionCall.args || {};
      const proposal = await buildProposal(args);
      const note = String(args.message || "").trim().slice(0, 800);
      if (!proposal) {
        return {
          reply:
            "I couldn't find those ingredients in stock right now. Try another dish, or check back a little later.",
          proposal: null,
        };
      }
      return {
        reply: note || textOf(parts) || `Here's a list for ${proposal.title}.`,
        proposal,
      };
    }

    // Send the model's turn back exactly as received (Gemini 3 validates the
    // thought signatures inside it), then answer every function call.
    contents.push({ role: "model", parts });
    const responses = [];
    for (const { functionCall: call } of calls) {
      const result =
        call.name === "search_products"
          ? await searchProducts(call.args?.queries, {
              department: call.args?.department,
              departments: store.departments,
            })
          : { error: `Unknown tool ${call.name}` };
      responses.push({
        functionResponse: {
          name: call.name,
          ...(call.id ? { id: call.id } : {}),
          response: { result },
        },
      });
    }
    contents.push({ role: "user", parts: responses });
  }

  return {
    reply: "That one took me too long to work out. Could you try a simpler request?",
    proposal: null,
  };
}

module.exports = {
  runAssistant,
  sanitizeMessages,
  searchProducts,
  buildProposal,
  loadStoreDepartments,
  systemPromptWithDepartments,
  AssistantError,
};