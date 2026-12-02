// lib/util/phone.js
// One canonical form for phone numbers so "0803 123 4567", "+234 803 123 4567"
// and "2348031234567" are all recognised as the SAME number. This is what makes
// "no two accounts with the same phone number" enforceable.

const NG_NATIONAL = /^[789][01]\d{8}$/; // 10 digits after the leading 0

// Nigerian mobile prefixes -> network. NOTE: number portability means a prefix
// is only a best guess, so the admin can override the network when crediting.
const NETWORK_PREFIXES = {
  mtn: ["0803", "0806", "0703", "0706", "0813", "0816", "0810", "0814", "0903", "0906", "0913", "0916", "0704", "07025", "07026"],
  airtel: ["0802", "0808", "0708", "0812", "0701", "0902", "0901", "0904", "0907", "0912"],
  glo: ["0805", "0807", "0705", "0815", "0811", "0905", "0915"],
  "9mobile": ["0809", "0818", "0817", "0909", "0908"],
};

const NETWORKS = Object.keys(NETWORK_PREFIXES);

function detectNetwork(localNumber) {
  if (!localNumber) return null;
  // longest prefix first so 07025 wins over 0702x
  const entries = Object.entries(NETWORK_PREFIXES).flatMap(([net, list]) =>
    list.map((p) => [net, p]),
  );
  entries.sort((a, b) => b[1].length - a[1].length);
  const hit = entries.find(([, prefix]) => localNumber.startsWith(prefix));
  return hit ? hit[0] : null;
}

/**
 * @returns {{ok:true,value:string,local:string|null,country:string|null,network:string|null}
 *          |{ok:false,reason:"empty"|"invalid"}}
 *  value  = canonical E.164 (e.g. +2348031234567) - what we store and compare
 *  local  = Nigerian local format (08031234567) when it is a Nigerian number
 */
function normalizePhone(raw) {
  if (raw === undefined || raw === null) return { ok: false, reason: "empty" };
  let s = String(raw).trim();
  if (!s) return { ok: false, reason: "empty" };

  if (s.startsWith("00")) s = `+${s.slice(2)}`; // 00234... -> +234...
  const hasPlus = s.startsWith("+");
  const digits = s.replace(/\D/g, "");
  if (!digits) return { ok: false, reason: "invalid" };

  let national;
  if (digits.startsWith("234") && digits.length === 13) national = digits.slice(3);
  else if (digits.startsWith("2340") && digits.length === 14) national = digits.slice(4); // +234 0803...
  else if (!hasPlus && digits.startsWith("0") && digits.length === 11) national = digits.slice(1);
  else if (!hasPlus && digits.length === 10) national = digits;

  if (national !== undefined) {
    if (!NG_NATIONAL.test(national)) return { ok: false, reason: "invalid" };
    const local = `0${national}`;
    return {
      ok: true,
      value: `+234${national}`,
      local,
      country: "NG",
      network: detectNetwork(local),
    };
  }

  // Any other international number must be written with a country code (+...)
  if (hasPlus && digits.length >= 8 && digits.length <= 15) {
    return { ok: true, value: `+${digits}`, local: null, country: null, network: null };
  }
  return { ok: false, reason: "invalid" };
}

/** Every way an already-stored number might have been written (for old data). */
function phoneVariants(normalized) {
  if (!normalized?.ok) return [];
  const out = new Set([normalized.value]);
  if (normalized.country === "NG") {
    const national = normalized.value.slice(4);
    out.add(`0${national}`);
    out.add(`234${national}`);
    out.add(national);
  }
  return [...out];
}

/** Login field: anything with an @ is an email, everything else is a phone. */
const looksLikeEmail = (v) => String(v || "").includes("@");

module.exports = {
  NETWORKS,
  normalizePhone,
  phoneVariants,
  detectNetwork,
  looksLikeEmail,
};
