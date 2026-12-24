const { Router } = require("express");
const {
  listActiveShippingZones,
  listAllShippingZones,
  addShippingZone,
  updateShippingZone,
  deleteShippingZone,
} = require("../controllers/shippingZone.controller");
const { authMiddleware } = require("../middleware/authMiddleware");

const shippingZoneRouter = Router();
const requireAdmin = (req, res, next) => {
  if (req.role !== 5000) {
    return res.status(403).send({ message: "Admin access required." });
  }
  return next();
};

// Public: countries the store currently ships to (drives checkout address forms).
shippingZoneRouter.get("/", listActiveShippingZones);

// Admin: every configured country, including inactive ones.
shippingZoneRouter.get("/all", authMiddleware, requireAdmin, listAllShippingZones);
shippingZoneRouter.post("/add", authMiddleware, requireAdmin, addShippingZone);
shippingZoneRouter.put("/edit", authMiddleware, requireAdmin, updateShippingZone);
shippingZoneRouter.delete("/delete/:id", authMiddleware, requireAdmin, deleteShippingZone);

module.exports = shippingZoneRouter;
