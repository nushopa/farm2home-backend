const DEFAULT_COOKIE_NAME = "access_token"; // storefront (customers)
const PORTAL_COOKIE_NAMES = {
  admin: "admin_token",
  rep: "rep_token",
  rider: "rider_token",
};

const ACCESS_TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // 24h

const hostFromHeaders = (headers = {}) => {
  const raw = headers.origin || headers.referer || headers.referrer || "";
  try {
    return new URL(String(raw)).hostname.toLowerCase();
  } catch {
    return "";
  }
};

const cookieNameFromHint = (headers = {}, query = {}) => {
  const hint = String(headers["x-portal"] || query?.portal || "")
    .trim()
    .toLowerCase();
  if (PORTAL_COOKIE_NAMES[hint]) return PORTAL_COOKIE_NAMES[hint];
  if (hint === "store") return DEFAULT_COOKIE_NAME;
  return null;
};

const cookieNameFromOrigin = (headers = {}) => {
  const host = hostFromHeaders(headers).replace(/^www\./, "");
  const sub = host.split(".")[0];
  if (host.includes(".") && PORTAL_COOKIE_NAMES[sub]) {
    return PORTAL_COOKIE_NAMES[sub];
  }
  return DEFAULT_COOKIE_NAME;
};

const cookieNameFromHeaders = (headers, query) =>
  cookieNameFromHint(headers, query) || cookieNameFromOrigin(headers);

const cookieNameForRequest = (req) =>
  cookieNameFromHeaders(req?.headers, req?.query);


const accessCookieOptions = () => ({
  httpOnly: true,
  secure: true,
  sameSite: "none",
  maxAge: ACCESS_TOKEN_TTL_MS,
  path: "/",
});

module.exports = {
  ACCESS_COOKIE_NAME: DEFAULT_COOKIE_NAME,
  ADMIN_COOKIE_NAME: PORTAL_COOKIE_NAMES.admin,
  cookieNameFromHeaders,
  cookieNameForRequest,
  accessCookieOptions,
  ACCESS_TOKEN_TTL_MS,
  ACCESS_TOKEN_TTL_JWT: "24h",
  AUTH_HEADER_PREFIX: "Bearer ",
};