const { Router } = require("express");
const Vendor = require("../models/Vendor");
const Branch = require("../models/Branch");
const { authMiddleware } = require("../middleware/authMiddleware");
const requireRole = require("../middleware/requireRole");
const ROLES = require("../constant/roles");
const wrap = require("../lib/util/asyncRoute");

const router = Router();
// Everything here is admin-only until branch staff logins are built.
router.use(authMiddleware, requireRole(ROLES.ADMIN));

const save = async (res, doc, body) => {
  if (!doc) return res.status(404).send({ message: "Not found." });
  const { _id, createdAt, updatedAt, ...fields } = body || {};
  doc.set(fields);
  await doc.save();
  res.send({ data: doc });
};

router.get(
  "/",
  wrap(async (req, res) => {
    res.send({ vendors: await Vendor.find().sort({ name: 1 }) });
  }),
);
router.post(
  "/",
  wrap(async (req, res) => {
    res.status(201).send({ data: await Vendor.create(req.body) });
  }),
);
router.put(
  "/branch/:id",
  wrap(async (req, res) =>
    save(res, await Branch.findById(req.params.id), req.body),
  ),
);
router.put(
  "/:id",
  wrap(async (req, res) =>
    save(res, await Vendor.findById(req.params.id), req.body),
  ),
);
router.get(
  "/:id/branches",
  wrap(async (req, res) => {
    res.send({
      branches: await Branch.find({ vendorId: req.params.id }).sort({
        name: 1,
      }),
    });
  }),
);
router.post(
  "/:id/branches",
  wrap(async (req, res) => {
    const vendor = await Vendor.findById(req.params.id);
    if (!vendor) return res.status(404).send({ message: "Vendor not found." });
    res
      .status(201)
      .send({
        data: await Branch.create({ ...req.body, vendorId: vendor._id }),
      });
  }),
);

module.exports = router;
