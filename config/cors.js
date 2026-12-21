const cors = require("cors");

// Env values may hold a trailing slash or a comma-separated list; browsers
// never send either in the Origin header, so normalise before comparing.
const fromEnv = (value) =>
  String(value || "")
    .split(",")
    .map((v) => v.trim().replace(/\/+$/, ""))
    .filter(Boolean);

// Allow both the bare and the "www." form of a host, so admin.nushopa.com and
// www.admin.nushopa.com both work.
const withWww = (origin) => {
  const m = origin.match(/^(https?:\/\/)(www\.)?(.+)$/);
  return m ? [`${m[1]}${m[3]}`, `${m[1]}www.${m[3]}`] : [origin];
};

const allowedOrigins = [
  ...new Set(
    [
      "https://nushopa.com",
      "https://rep.nushopa.com",
      "https://admin.nushopa.com",
      "https://rider.nushopa.com",
      ...fromEnv(process.env.R_URL),
      ...fromEnv(process.env.ADMIN_URL),
      ...fromEnv(process.env.D_URL),
      ...fromEnv(process.env.EXTRA_ORIGINS),
    ].flatMap(withWww),
  ),
  "http://localhost:5173",
  "http://localhost:5174",
  "http://localhost:5175",
  "http://localhost:4173",
  "http://127.0.0.1:4173",
];

// Log once at startup so it's visible in Render's deploy logs
console.log("🌐 CORS allowed origins:", allowedOrigins);

const corsOptions = {
  origin: (origin, callback) => {
    // No Origin header = same-origin, curl, server-to-server, or the
    // mobile app — never subject to CORS, always allow.
    if (!origin) return callback(null, true);

    if (allowedOrigins.includes(origin)) {
      return callback(null, true);
    }

    console.warn(`Blocked CORS request from origin: ${origin}`);
    return callback(new Error("Not allowed by CORS"));
  },
  credentials: true,
  optionsSuccessStatus: 200,
  maxAge: 86400,
};

const corsMiddleware = cors(corsOptions);
// socket.io (server.js) reuses the same allow-list.
corsMiddleware.allowedOrigins = allowedOrigins;

module.exports = corsMiddleware;