// Express 4 does not catch errors from async handlers by itself.
module.exports = (handler) => async (req, res, next) => {
  try {
    await handler(req, res);
  } catch (error) {
    if (error.code === 11000) return res.status(409).send({ message: "That already exists." });
    if (error.name === "ValidationError" || error.name === "CastError") {
      return res.status(400).send({ message: error.message });
    }
    next(error);
  }
};
