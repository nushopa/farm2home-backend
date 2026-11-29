const jwt = require("jsonwebtoken");
const cookie = require("cookie");
const BlacklistedToken = require("../../models/BlacklistedToken");
const {
  ACCESS_COOKIE_NAME,
  AUTH_HEADER_PREFIX,
} = require("../../constant/authConstants");

/**
 * Returns the admin's user id if this socket belongs to a signed-in admin,
 * otherwise null. The token is read from the same httpOnly cookie the REST
 * API uses (or an `auth.token` / Authorization header for non-browser clients).
 */
async function authenticateAdminSocket(socket) {
  try {
    const headers = socket.handshake?.headers || {};
    let token = null;

    if (headers.cookie) {
      token = cookie.parse(headers.cookie)[ACCESS_COOKIE_NAME] || null;
    }
    if (!token && socket.handshake?.auth?.token) {
      token = String(socket.handshake.auth.token).replace(AUTH_HEADER_PREFIX, "");
    }
    if (!token && headers.authorization?.startsWith(AUTH_HEADER_PREFIX)) {
      token = headers.authorization.slice(AUTH_HEADER_PREFIX.length);
    }
    if (!token) return null;

    if (await BlacklistedToken.findOne({ token })) return null;

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    if (!decoded?.userId || Number(decoded.role) !== 5000) return null;
    return String(decoded.userId);
  } catch {
    return null;
  }
}

module.exports = { authenticateAdminSocket };
