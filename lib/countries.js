let regionDisplayNames = null;
try {
  regionDisplayNames = new Intl.DisplayNames(["en"], { type: "region" });
} catch {
  regionDisplayNames = null;
}

/** Human-readable country name for a 2-letter ISO code, falling back to the code. */
function countryName(code) {
  const normalized = String(code || "").trim().toUpperCase();
  if (!normalized) return "";
  try {
    return regionDisplayNames?.of(normalized) || normalized;
  } catch {
    return normalized;
  }
}

module.exports = { countryName };
