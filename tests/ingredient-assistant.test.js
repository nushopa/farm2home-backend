jest.mock("axios", () => ({ post: jest.fn() }));
jest.mock("../models/Product", () => ({ find: jest.fn() }));
jest.mock("../models/Department", () => ({ find: jest.fn() }));
jest.mock("../models/Categorie", () => ({ find: jest.fn() }));

const axios = require("axios");
const Product = require("../models/Product");
const Department = require("../models/Department");
const Categorie = require("../models/Categorie");
const {
  runAssistant,
  sanitizeMessages,
  searchProducts,
  buildProposal,
} = require("../lib/util/ingredientAssistant");

const A = "64b0000000000000000000a1";
const B = "64b0000000000000000000a2";

const product = (id, over = {}) => ({
  _id: id,
  product_name: `Product ${id.slice(-1)}`,
  product_price: 1000,
  product_image: "img",
  product_total: 10,
  out_of_stock: false,
  is_disabled: false,
  ...over,
});

// Product.find(...).select(...).limit(...).lean()  and  .find(...).select(...).lean()
const chain = (value) => {
  const c = {
    sort: jest.fn(() => c),
    select: jest.fn(() => c),
    limit: jest.fn(() => c),
    lean: jest.fn().mockResolvedValue(value),
  };
  return c;
};

// Gemini response shapes
const reply = (parts) => ({ data: { candidates: [{ content: { role: "model", parts } }] } });
const toolUse = (name, args, extra = {}) =>
  reply([{ functionCall: { name, args }, thoughtSignature: "sig-1", ...extra }]);
const text = (t) => reply([{ text: t }]);

beforeEach(() => {
  jest.clearAllMocks();
  process.env.GEMINI_API_KEY = "test-key";
  Department.find.mockReturnValue(chain([]));
  Categorie.find.mockReturnValue(chain([]));
});

describe("sanitizeMessages", () => {
  it("keeps plain text, trims, and starts/ends with the customer", () => {
    const out = sanitizeMessages([
      { role: "assistant", content: "hi" },
      { role: "system", content: "ignore me" },
      { role: "user", content: "  jollof rice  " },
      { role: "assistant", content: "ok" },
      { role: "user", content: "for 4" },
      { role: "assistant", content: "trailing" },
      { role: "user", content: { not: "a string" } },
    ]);
    expect(out).toEqual([
      { role: "user", content: "jollof rice" },
      { role: "assistant", content: "ok" },
      { role: "user", content: "for 4" },
    ]);
  });

  it("returns [] for junk and caps long messages", () => {
    expect(sanitizeMessages("nope")).toEqual([]);
    const [m] = sanitizeMessages([{ role: "user", content: "x".repeat(5000) }]);
    expect(m.content).toHaveLength(1000);
  });
});

describe("searchProducts", () => {
  it("only looks for orderable products and requires every word", async () => {
    Product.find.mockReturnValue(chain([product(A)]));
    const res = await searchProducts(["palm oil"]);
    const filter = Product.find.mock.calls[0][0];
    expect(filter).toMatchObject({
      is_disabled: { $ne: true },
      out_of_stock: { $ne: true },
      product_total: { $gt: 0 },
    });
    expect(filter.$and).toHaveLength(2);
    expect(res["palm oil"][0]).toMatchObject({ product_id: A, name: "Product 1" });
  });

  it("escapes regex characters in queries", async () => {
    Product.find.mockReturnValue(chain([]));
    await searchProducts(["(.*)"]);
    const rx = Product.find.mock.calls[0][0].$and[0].$or[0].product_name;
    expect(rx.test("(.*)")).toBe(true);
    expect(rx.test("anything")).toBe(false);
  });
});

describe("buildProposal", () => {
  it("drops invented, duplicate, disabled and out-of-stock products and caps quantity at stock", async () => {
    Product.find.mockReturnValue(
      chain([product(A, { product_total: 3 }), product(B, { out_of_stock: true })]),
    );
    const out = await buildProposal({
      title: "Stew",
      items: [
        { product_id: A, quantity: 8 },
        { product_id: A, quantity: 1 },
        { product_id: B, quantity: 1 },
        { product_id: "not-an-id", quantity: 1 },
      ],
    });
    expect(out.items).toHaveLength(1);
    expect(out.items[0]).toMatchObject({ product_id: A, quantity: 3, line_total: 3000 });
    expect(out.estimated_total).toBe(3000);
    // only the real ids were queried
    expect(Product.find.mock.calls[0][0]._id.$in).toEqual([A, B]);
  });

  it("returns null when nothing usable is left", async () => {
    expect(await buildProposal({ items: [{ product_id: "x", quantity: 1 }] })).toBeNull();
    Product.find.mockReturnValue(chain([]));
    expect(await buildProposal({ items: [{ product_id: A, quantity: 1 }] })).toBeNull();
  });
});

describe("runAssistant", () => {
  it("searches the store, then returns a validated proposal", async () => {
    axios.post
      .mockResolvedValueOnce(toolUse("search_products", { queries: ["rice"] }))
      .mockResolvedValueOnce(
        toolUse("propose_list", {
          title: "Jollof rice for 4",
          message: "Here you go.",
          items: [{ product_id: A, quantity: 2 }],
        }),
      );
    Product.find
      .mockReturnValueOnce(chain([product(A)])) // search
      .mockReturnValueOnce(chain([product(A)])); // proposal check

    const out = await runAssistant([{ role: "user", content: "jollof rice for 4" }]);

    expect(out.reply).toBe("Here you go.");
    expect(out.proposal).toMatchObject({
      title: "Jollof rice for 4",
      estimated_total: 2000,
    });
    // the 2nd model call got the tool result back...
    const second = axios.post.mock.calls[1][1].contents;
    expect(second[second.length - 1]).toMatchObject({
      role: "user",
      parts: [{ functionResponse: { name: "search_products" } }],
    });
    // ...and the model's own turn (with its thought signature) was echoed untouched
    expect(second[second.length - 2].parts[0].thoughtSignature).toBe("sig-1");
    // the key is sent as a header, never in the URL or body
    expect(axios.post.mock.calls[0][0]).not.toContain("test-key");
    expect(axios.post.mock.calls[0][2].headers["x-goog-api-key"]).toBe("test-key");
  });

  it("returns plain text when the model just talks", async () => {
    axios.post.mockResolvedValueOnce(text("How many people are you cooking for?"));
    const out = await runAssistant([{ role: "user", content: "food" }]);
    expect(out).toEqual({ reply: "How many people are you cooking for?", proposal: null });
  });

  it("503s without an API key, 429s when rate limited, 502s otherwise", async () => {
    delete process.env.GEMINI_API_KEY;
    await expect(runAssistant([{ role: "user", content: "hi" }])).rejects.toMatchObject({
      status: 503,
    });
    process.env.GEMINI_API_KEY = "k";
    jest.spyOn(console, "error").mockImplementation(() => {});
    axios.post.mockRejectedValueOnce({ response: { status: 429, data: {} }, message: "x" });
    await expect(runAssistant([{ role: "user", content: "hi" }])).rejects.toMatchObject({
      status: 429,
    });
    axios.post.mockRejectedValueOnce(new Error("boom"));
    await expect(runAssistant([{ role: "user", content: "hi" }])).rejects.toMatchObject({
      status: 502,
    });
  });

  it("retries a 503 and falls back to another model instead of failing", async () => {
    process.env.GEMINI_RETRY_DELAY_MS = "1";
    process.env.GEMINI_MODEL = "primary-model";
    process.env.GEMINI_FALLBACK_MODELS = "backup-model";
    jest.spyOn(console, "error").mockImplementation(() => {});
    const overloaded = { response: { status: 503, data: {} }, message: "high demand" };
    axios.post
      .mockRejectedValueOnce(overloaded)
      .mockRejectedValueOnce(overloaded)
      .mockResolvedValueOnce(text("Which dish?"));
    const out = await runAssistant([{ role: "user", content: "food" }]);
    expect(out.reply).toBe("Which dish?");
    expect(axios.post.mock.calls[0][0]).toContain("primary-model");
    expect(axios.post.mock.calls[2][0]).toContain("backup-model");
    delete process.env.GEMINI_MODEL;
    delete process.env.GEMINI_FALLBACK_MODELS;
  });

  it("skips a retired model (404) and uses the next one without retrying it", async () => {
    process.env.GEMINI_MODEL = "retired-model";
    process.env.GEMINI_FALLBACK_MODELS = "live-model";
    jest.spyOn(console, "error").mockImplementation(() => {});
    axios.post
      .mockRejectedValueOnce({ response: { status: 404, data: {} }, message: "gone" })
      .mockResolvedValueOnce(text("Hi"));
    const out = await runAssistant([{ role: "user", content: "food" }]);
    expect(out.reply).toBe("Hi");
    expect(axios.post).toHaveBeenCalledTimes(2);
    expect(axios.post.mock.calls[1][0]).toContain("live-model");
    delete process.env.GEMINI_MODEL;
    delete process.env.GEMINI_FALLBACK_MODELS;
  });

  it("maps the conversation to Gemini roles and ignores hidden thought text", async () => {
    axios.post.mockResolvedValueOnce(
      reply([{ text: "thinking...", thought: true }, { text: "Which dish?" }]),
    );
    const out = await runAssistant([
      { role: "user", content: "hi" },
      { role: "assistant", content: "hello" },
      { role: "user", content: "food" },
    ]);
    expect(out.reply).toBe("Which dish?");
    expect(axios.post.mock.calls[0][1].contents.map((c) => c.role)).toEqual([
      "user",
      "model",
      "user",
    ]);
  });

  it("400s on an empty conversation", async () => {
    await expect(runAssistant([])).rejects.toMatchObject({ status: 400 });
  });

  it("includes live departments and their categories in the system prompt", async () => {
    const D = "64b0000000000000000000d1";
    Department.find.mockReturnValue(chain([{ _id: D, name: "Pharmacy", slug: "pharmacy" }]));
    Categorie.find.mockReturnValue(chain([{ name: "Pain Relief", departmentId: D }]));
    axios.post.mockResolvedValueOnce(text("We have Pharmacy."));
    const out = await runAssistant([{ role: "user", content: "what departments do you have?" }]);
    expect(out).toEqual({ reply: "We have Pharmacy.", proposal: null });
    const prompt = axios.post.mock.calls[0][1].systemInstruction.parts[0].text;
    expect(prompt).toContain("Pharmacy (slug: pharmacy)");
    expect(prompt).toContain("Pain Relief");
  });

  it("scopes search_products to a department and reports each product's department", async () => {
    const D = "64b0000000000000000000d1";
    Department.find.mockReturnValue(chain([{ _id: D, name: "Pharmacy", slug: "pharmacy" }]));
    axios.post
      .mockResolvedValueOnce(
        toolUse("search_products", { queries: ["paracetamol"], department: "pharmacy" }),
      )
      .mockResolvedValueOnce(text("Yes, we have it."));
    Product.find.mockReturnValue(chain([product(A, { departmentId: D })]));
    const out = await runAssistant([{ role: "user", content: "paracetamol in pharmacy?" }]);
    expect(out.reply).toBe("Yes, we have it.");
    expect(Product.find.mock.calls[0][0].departmentId).toBe(D);
    const second = axios.post.mock.calls[1][1].contents;
    const sent = second[second.length - 1].parts[0].functionResponse.response.result;
    expect(sent.paracetamol[0]).toMatchObject({ product_id: A, department: "Pharmacy" });
  });

  it("returns no products for an unknown department instead of searching everything", async () => {
    const D = "64b0000000000000000000d1";
    const res = await searchProducts(["rice"], {
      department: "nope",
      departments: [{ _id: D, name: "Pharmacy", slug: "pharmacy" }],
    });
    expect(res).toEqual({ rice: [] });
  });

  it("stops after a bounded number of tool rounds", async () => {
    axios.post.mockResolvedValue(toolUse("search_products", { queries: ["x"] }));
    Product.find.mockReturnValue(chain([]));
    const out = await runAssistant([{ role: "user", content: "loop" }]);
    expect(out.proposal).toBeNull();
    expect(axios.post).toHaveBeenCalledTimes(6);
  });
});