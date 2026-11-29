const {
  getStoreStatus,
  setStoreStatus,
} = require("../lib/util/storeStatus");

// Public: the customer app polls this to show the "market closed" state.
module.exports.getStatus = async (req, res, next) => {
  try {
    const status = await getStoreStatus();
    res.set("Cache-Control", "no-store");
    return res.status(200).send(status);
  } catch (error) {
    next(error);
  }
};

// Admin only (see routes/store.route.js).
module.exports.updateStatus = async (io, req, res, next) => {
  try {
    const { is_open, closed_message } = req.body;

    if (typeof is_open !== "boolean") {
      return res.status(400).send({ message: "is_open must be true or false." });
    }
    if (closed_message !== undefined && typeof closed_message !== "string") {
      return res.status(400).send({ message: "closed_message must be text." });
    }
    if (typeof closed_message === "string" && closed_message.length > 300) {
      return res
        .status(400)
        .send({ message: "closed_message must be 300 characters or fewer." });
    }

    const status = await setStoreStatus({
      is_open,
      closed_message,
      updated_by: req.userId,
    });

    // Let any connected client react immediately; polling is the fallback.
    if (io) io.emit("store-status", status);

    return res.status(200).send({
      message: is_open ? "Market is now open." : "Market is now closed.",
      ...status,
    });
  } catch (error) {
    next(error);
  }
};
