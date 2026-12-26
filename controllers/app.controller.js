const {
  getAppUpdatePolicy,
  setAppUpdatePolicy,
} = require("../lib/util/appUpdatePolicy");

// Public: the mobile app checks this on launch/resume to decide whether it must update.
module.exports.getUpdatePolicy = async (req, res, next) => {
  try {
    const policy = await getAppUpdatePolicy({
      platform: req.query.platform,
      version: req.query.version,
    });
    res.set("Cache-Control", "no-store");
    return res.status(200).send(policy);
  } catch (error) {
    next(error);
  }
};

// Admin only (see routes/app.route.js).
module.exports.updateUpdatePolicy = async (req, res, next) => {
  try {
    const policy = await setAppUpdatePolicy({
      ...req.body,
      updated_by: req.userId,
    });
    return res.status(200).send({
      message: policy.force_update
        ? "Force update policy saved."
        : "Force update disabled.",
      ...policy,
    });
  } catch (error) {
    if (error?.isValidation) {
      return res.status(error.status || 400).send({ message: error.message });
    }
    next(error);
  }
};
