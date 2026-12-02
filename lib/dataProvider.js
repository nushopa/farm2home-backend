// lib/dataProvider.js
// Sends a data bundle to a Nigerian phone number.
//
//   DATA_PROVIDER=manual (default)  nothing is sent automatically: after approving,
//                                   an admin buys the data themselves and presses
//                                   "Mark as credited".
//   DATA_PROVIDER=vtpass            approving also buys the data through VTpass.
//
// VTpass env (see docs/REFERRALS.md):
//   VTPASS_API_KEY, VTPASS_SECRET_KEY
//   VTPASS_BASE_URL     default https://vtpass.com/api  (sandbox: https://sandbox.vtpass.com/api)
//   VTPASS_PLAN_MTN / _AIRTEL / _GLO / _9MOBILE   the variation_code of the 1GB plan
//                       on each network (list them with GET /service-variations?serviceID=mtn-data)

const axios = require("axios");

const VTPASS_SERVICE = {
  mtn: "mtn-data",
  airtel: "airtel-data",
  glo: "glo-data",
  "9mobile": "etisalat-data",
};

const providerName = () => (process.env.DATA_PROVIDER === "vtpass" ? "vtpass" : "manual");

/** VTpass wants request ids to start with the Lagos date+time as YYYYMMDDHHmm. */
function lagosStamp(date = new Date()) {
  const lagos = new Date(date.getTime() + 60 * 60 * 1000); // UTC+1, no DST
  const p = (n) => String(n).padStart(2, "0");
  return `${lagos.getUTCFullYear()}${p(lagos.getUTCMonth() + 1)}${p(lagos.getUTCDate())}${p(lagos.getUTCHours())}${p(lagos.getUTCMinutes())}`;
}

const buildRequestId = (rewardId, date) => `${lagosStamp(date)}${String(rewardId)}`;

const client = () =>
  axios.create({
    baseURL: process.env.VTPASS_BASE_URL || "https://vtpass.com/api",
    timeout: 30000,
    headers: {
      "api-key": process.env.VTPASS_API_KEY,
      "secret-key": process.env.VTPASS_SECRET_KEY,
    },
  });

/** Map a VTpass response onto our three outcomes. */
function interpretVtpass(data) {
  const txStatus = String(data?.content?.transactions?.status || "").toLowerCase();
  const reference = data?.content?.transactions?.transactionId || data?.requestId || null;

  if (data?.code === "000") {
    if (txStatus === "delivered") return { outcome: "credited", reference };
    if (txStatus === "failed" || txStatus === "reversed") {
      return { outcome: "failed", reference, reason: data?.response_description || "Provider reported failure" };
    }
    return { outcome: "processing", reference }; // pending / initiated / processing
  }
  // Any other top-level code is a rejected request (bad plan, low wallet, ...)
  return { outcome: "failed", reference, reason: data?.response_description || `Provider error ${data?.code}` };
}

async function creditVtpass({ requestId, network, localPhone }) {
  const serviceID = VTPASS_SERVICE[network];
  if (!serviceID) return { outcome: "failed", reason: `Unsupported network: ${network}` };

  const variation = process.env[`VTPASS_PLAN_${network.toUpperCase()}`];
  if (!variation) {
    return { outcome: "failed", reason: `No data plan configured for ${network} (set VTPASS_PLAN_${network.toUpperCase()})` };
  }
  if (!process.env.VTPASS_API_KEY || !process.env.VTPASS_SECRET_KEY) {
    return { outcome: "failed", reason: "VTpass credentials are not configured" };
  }

  try {
    const { data } = await client().post("/pay", {
      request_id: requestId,
      serviceID,
      billersCode: localPhone,
      variation_code: variation,
      phone: localPhone,
    });
    return interpretVtpass(data);
  } catch (err) {
    // A timeout / network error does NOT mean the data was not sent. Report it as
    // "processing" so it is re-queried by request id instead of paid twice.
    if (!err.response) return { outcome: "processing", reason: "No response from provider; check status before retrying" };
    return { outcome: "failed", reason: err.response.data?.response_description || err.message };
  }
}

async function queryVtpass(requestId) {
  try {
    const { data } = await client().post("/requery", { request_id: requestId });
    return interpretVtpass(data);
  } catch (err) {
    return { outcome: "processing", reason: err.message };
  }
}

module.exports = {
  providerName,
  lagosStamp,
  buildRequestId,
  interpretVtpass,
  creditVtpass,
  queryVtpass,
};
