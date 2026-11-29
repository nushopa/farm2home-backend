/**
 * Checks, outside the app, whether Gemini works with your key.
 * It tries each model and prints what Google answers, so you can tell
 * "bad key" from "model not found" from "overloaded" from "quota".
 *
 *   node scripts/testAssistant.js                      # uses GEMINI_API_KEY from .env
 *   GEMINI_API_KEY=xxxx node scripts/testAssistant.js  # or pass the key inline
 *
 * The key is never printed.
 */
require("dotenv").config();
const axios = require("axios");

const KEY = (process.env.GEMINI_API_KEY || "").trim();
const BASE = "https://generativelanguage.googleapis.com/v1beta/models";
// Always tests the full list (it ignores GEMINI_MODEL on purpose). To test
// specific models, pass them as an argument:
//   node scripts/testAssistant.js gemini-3.5-flash-lite,gemini-2.5-flash-lite
const MODELS = (
  process.argv[2] ||
  "gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3.6-flash,gemini-3.5-flash,gemini-3.7-flash,gemini-3.8-flash"
)
  .split(",")
  .map((m) => m.trim())
  .filter(Boolean);

const explain = (status) =>
  ({
    400: "Bad request. Often an invalid API key or an unsupported setting.",
    401: "Not authorised. The key is wrong or missing.",
    403: "Forbidden. The key is restricted, disabled, or the Generative Language API is not enabled for it.",
    404: "Model not found. The model name is wrong or not available to this key.",
    429: "Rate limit or daily quota reached for this key/model.",
    500: "Google internal error. Try again.",
    503: "Google says the model is overloaded. Try again or use another model.",
  })[status] || "Unexpected status.";

(async () => {
  if (!KEY) {
    console.error("GEMINI_API_KEY is not set (checked env and .env).");
    process.exit(1);
  }
  console.log(`Key found (${KEY.length} characters, starts with "${KEY.slice(0, 3)}...").\n`);

  let anyOk = false;
  for (const model of MODELS) {
    const started = Date.now();
    try {
      const { data } = await axios.post(
        `${BASE}/${encodeURIComponent(model)}:generateContent`,
        { contents: [{ role: "user", parts: [{ text: "Reply with the single word: ok" }] }] },
        { headers: { "x-goog-api-key": KEY }, timeout: 30000 },
      );
      const text = (data.candidates?.[0]?.content?.parts || [])
        .filter((p) => !p.thought && p.text)
        .map((p) => p.text)
        .join("")
        .trim();
      console.log(`OK   ${model.padEnd(20)} ${Date.now() - started}ms  reply: "${text.slice(0, 40)}"`);
      anyOk = true;
      // The assistant depends on function calling, so check that too.
      try {
        const t = await axios.post(
          `${BASE}/${encodeURIComponent(model)}:generateContent`,
          {
            contents: [{ role: "user", parts: [{ text: "Find tomatoes in the store." }] }],
            tools: [{ functionDeclarations: [{
              name: "search_products",
              description: "Search the store.",
              parameters: { type: "object", properties: { queries: { type: "array", items: { type: "string" } } }, required: ["queries"] },
            }] }],
          },
          { headers: { "x-goog-api-key": KEY }, timeout: 30000 },
        );
        const called = (t.data.candidates?.[0]?.content?.parts || []).some((p) => p.functionCall);
        console.log(`     function calling: ${called ? "works" : "model did not call the tool"}`);
      } catch (e) {
        console.log(`     function calling: FAILED ${e.response?.status ?? e.code} ${String(e.response?.data?.error?.message || "").slice(0, 120)}`);
      }
    } catch (err) {
      const status = err.response?.status;
      const msg = err.response?.data?.error?.message || err.code || err.message;
      console.log(`FAIL ${model.padEnd(20)} ${status ?? "no response"}  ${String(msg).slice(0, 160)}`);
      console.log(`     -> ${status ? explain(status) : "Network problem or timeout reaching Google."}`);
    }
  }
  console.log(anyOk ? "\nAt least one model works with this key." : "\nNo model worked. Fix the first FAIL above.");
})();