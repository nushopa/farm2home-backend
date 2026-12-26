const AppUpdatePolicy = require("../../models/AppUpdatePolicy");

const POLICY_KEY = "mobile";
const DEFAULT_UPDATE_MESSAGE =
  "A newer version of Nushopa is required. Please update the app to continue.";
const DEFAULT_ANDROID_STORE_URL =
  "https://play.google.com/store/apps/details?id=com.believefuture.nushopamobile";
const MAX_MESSAGE_LENGTH = 300;
const MAX_URL_LENGTH = 500;

function validationError(message) {
  const err = new Error(message);
  err.status = 400;
  err.isValidation = true;
  return err;
}

/** Returns [major, minor, patch] or null when the value is not x, x.y or x.y.z. */
function parseVersion(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!/^\d+(\.\d+){0,2}$/.test(trimmed)) return null;
  const parts = trimmed.split(".").map(Number);
  while (parts.length < 3) parts.push(0);
  return parts;
}

function compareVersions(a, b) {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) return null;
  for (let index = 0; index < 3; index += 1) {
    if (left[index] !== right[index])
      return left[index] < right[index] ? -1 : 1;
  }
  return 0;
}

function cleanUrl(value) {
  if (typeof value !== "string") return "";
  return value.trim();
}

function normalizeVersion(value) {
  return parseVersion(value) ? value.trim() : "";
}

function isUpdateRequired({ forceUpdate, minimumVersion, currentVersion }) {
  if (!forceUpdate) return false;
  const comparison = compareVersions(currentVersion, minimumVersion);
  return comparison !== null && comparison < 0;
}

async function getAppUpdatePolicy({ platform, version } = {}) {
  const doc = await AppUpdatePolicy.findOne({ key: POLICY_KEY }).lean();
  const forceUpdate = doc?.force_update === true;
  const minimumVersion = normalizeVersion(doc?.minimum_version);
  const customMessage =
    typeof doc?.message === "string" ? doc.message.trim() : "";
  const androidStoreUrl =
    cleanUrl(doc?.android_store_url) || DEFAULT_ANDROID_STORE_URL;
  const iosStoreUrl = cleanUrl(doc?.ios_store_url);
  const requestedPlatform =
    platform === "android" || platform === "ios" ? platform : null;
  const currentVersion = typeof version === "string" ? version.trim() : "";

  const storeUrl =
    requestedPlatform === "android"
      ? androidStoreUrl
      : requestedPlatform === "ios"
        ? iosStoreUrl
        : "";

  return {
    force_update: forceUpdate,
    minimum_version: minimumVersion,
    update_required: isUpdateRequired({
      forceUpdate,
      minimumVersion,
      currentVersion,
    }),
    message: customMessage || DEFAULT_UPDATE_MESSAGE,
    store_url: storeUrl,
    android_store_url: androidStoreUrl,
    ios_store_url: iosStoreUrl,
    platform: requestedPlatform,
    current_version: currentVersion || null,
    updatedAt: doc?.updatedAt || null,
  };
}

function validateStoreUrl(value, field) {
  if (typeof value !== "string") {
    throw validationError(`${field} must be text.`);
  }
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (trimmed.length > MAX_URL_LENGTH) {
    throw validationError(
      `${field} must be ${MAX_URL_LENGTH} characters or fewer.`,
    );
  }
  if (!/^https?:\/\/\S+$/i.test(trimmed)) {
    throw validationError(`${field} must start with http:// or https://.`);
  }
  return trimmed;
}

async function setAppUpdatePolicy({
  force_update,
  minimum_version,
  message,
  android_store_url,
  ios_store_url,
  updated_by,
} = {}) {
  if (typeof force_update !== "boolean") {
    throw validationError("force_update must be true or false.");
  }

  const update = { force_update };

  if (minimum_version !== undefined) {
    if (typeof minimum_version !== "string") {
      throw validationError("minimum_version must be text.");
    }
    const trimmed = minimum_version.trim();
    if (trimmed && !parseVersion(trimmed)) {
      throw validationError(
        "minimum_version must use numbers separated by dots, e.g. 1.2.3.",
      );
    }
    if (force_update && !trimmed) {
      throw validationError(
        "minimum_version is required when force_update is enabled.",
      );
    }
    update.minimum_version = trimmed;
  } else if (force_update) {
    throw validationError(
      "minimum_version is required when force_update is enabled.",
    );
  }

  if (message !== undefined) {
    if (typeof message !== "string") {
      throw validationError("message must be text.");
    }
    const trimmed = message.trim();
    if (trimmed.length > MAX_MESSAGE_LENGTH) {
      throw validationError(
        `message must be ${MAX_MESSAGE_LENGTH} characters or fewer.`,
      );
    }
    update.message = trimmed;
  }

  if (android_store_url !== undefined) {
    update.android_store_url = validateStoreUrl(
      android_store_url,
      "android_store_url",
    );
  }
  if (ios_store_url !== undefined) {
    update.ios_store_url = validateStoreUrl(ios_store_url, "ios_store_url");
  }
  if (updated_by) update.updated_by = updated_by;

  await AppUpdatePolicy.findOneAndUpdate(
    { key: POLICY_KEY },
    { $set: update },
    { upsert: true },
  );
  return getAppUpdatePolicy();
}

module.exports = {
  DEFAULT_UPDATE_MESSAGE,
  DEFAULT_ANDROID_STORE_URL,
  compareVersions,
  parseVersion,
  isUpdateRequired,
  getAppUpdatePolicy,
  setAppUpdatePolicy,
};
