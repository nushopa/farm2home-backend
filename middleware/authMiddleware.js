const jwt = require("jsonwebtoken");
const BlacklistedToken = require("../models/BlacklistedToken");
const {
  cookieNameForRequest,
  accessCookieOptions,
  ACCESS_TOKEN_TTL_MS,
  ACCESS_TOKEN_TTL_JWT,
  AUTH_HEADER_PREFIX,
} = require("../constant/authConstants");

const clearStaleCookie = (req, res) => {
  const { maxAge, ...options } = accessCookieOptions();
  res.clearCookie(cookieNameForRequest(req), options);
};

const getBearerToken = (req) => {
  const authHeader = req.headers["authorization"];
  if (authHeader && authHeader.startsWith(AUTH_HEADER_PREFIX)) {
    return authHeader.slice(AUTH_HEADER_PREFIX.length);
  }
  return null;
};

/**
 * User/admin/rep auth. Payload: { userId, role }.
 * Token source: Authorization header first (mobile), then this portal's cookie.
 * Web sessions are sliding: past half its life, a cookie token is renewed.
 */
const authMiddleware = async (req, res, next) => {
  const bearerToken = getBearerToken(req);
  const cookieName = cookieNameForRequest(req);
  const token = bearerToken || req.cookies?.[cookieName] || null;
  const usingCookie = !bearerToken && !!token;

  try {
    if (!token) {
      return res.status(401).json({ message: "Unauthorized - No token provided" });
    }

    const isBlacklisted = await BlacklistedToken.findOne({ token });
    if (isBlacklisted) {
      if (usingCookie) clearStaleCookie(req, res);
      return res.status(401).json({ message: "Unauthorized - Token has been invalidated" });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    // Reject tokens of another type (e.g. driver tokens carry { id, email })
    if (!decoded?.userId) {
      return res.status(401).json({ message: "Unauthorized - Invalid token" });
    }

    req.userId = decoded.userId;
    req.role = decoded.role;

    if (usingCookie && decoded.exp) {
      const remainingMs = decoded.exp * 1000 - Date.now();
      if (remainingMs < ACCESS_TOKEN_TTL_MS / 2) {
        const fresh = jwt.sign(
          { userId: decoded.userId, role: decoded.role },
          process.env.JWT_SECRET,
          { expiresIn: ACCESS_TOKEN_TTL_JWT },
        );
        res.cookie(cookieName, fresh, accessCookieOptions());
      }
    }

    next();
  } catch (error) {
    // Only a token problem means "logged out". A DB hiccup is a 500.
    if (error instanceof jwt.JsonWebTokenError) {
      if (usingCookie) clearStaleCookie(req, res);
      return res.status(401).json({
        message:
          error.name === "TokenExpiredError"
            ? "Unauthorized - Token has expired. Please log in again."
            : "Unauthorized - Invalid token. Please log in again.",
      });
    }
    next(error);
  }
};

const driverAuthMiddleware = (req, res, next) => {
  try {
    const token = getBearerToken(req);
    if (!token) {
      return res.status(401).send({ message: "Unauthorized" });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    if (!decoded?.id) {
      return res.status(401).send({ message: "Unauthorized" });
    }

    req.driverId = decoded.id;
    next();
  } catch (error) {
    return res.status(401).send({ message: "Invalid or expired token" });
  }
};

module.exports = { authMiddleware, driverAuthMiddleware };