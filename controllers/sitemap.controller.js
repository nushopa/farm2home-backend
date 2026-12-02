const Story = require("../models/Story");
const Product = require("../models/Product");

const SITE = (process.env.SITE_URL || "https://nushopa.com").replace(/\/+$/, "");
const STATIC_PAGES = ["/", "/about-us", "/help", "/contact", "/merchant", "/stories", "/terms-and-conditions", "/privacy-policy"];

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const entry = (path, lastmod) =>
  `<url><loc>${esc(SITE + path)}</loc>${lastmod ? `<lastmod>${new Date(lastmod).toISOString()}</lastmod>` : ""}</url>`;

async function sitemap(req, res) {
  try {
    const [stories, products] = await Promise.all([
      Story.find({ status: "published" }).select("slug updatedAt").lean(),
      Product.find({ is_disabled: { $ne: true } }).select("updatedAt").lean(),
    ]);

    const urls = [
      ...STATIC_PAGES.map((p) => entry(p)),
      ...stories.map((s) => entry(`/stories/${s.slug}`, s.updatedAt)),
      ...products.map((p) => entry(`/product/${p._id}`, p.updatedAt)), // only valid once Step 3 (public products) is done
    ];

    res.set("Content-Type", "application/xml");
    res.set("Cache-Control", "public, max-age=3600");
    res.send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join("")}</urlset>`);
  } catch (err) {
    console.error("sitemap:", err);
    res.status(500).send("Could not build sitemap");
  }
}

module.exports = sitemap;