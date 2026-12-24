const Department = require("../models/Department");
const Branch = require("../models/Branch");
const Vendor = require("../models/Vendor");
const { DEFAULT_SLUG } = require("../lib/department");

const FIELDS = [
  "name", "slug", "imageUrl", "status", "sortOrder",
  "usesBranchPicker", "tracksStock", "needsPrescription", "minOrder",
];
const pick = (body = {}) =>
  Object.fromEntries(FIELDS.filter((k) => body[k] !== undefined).map((k) => [k, body[k]]));

// GET /department  (public: what web and mobile show)
async function getLiveDepartments(req, res) {
  const departments = await Department.find({ status: "live" }).sort({ sortOrder: 1 });
  res.set("Cache-Control", "public, max-age=60").send({ departments });
}

// GET /department/all  (admin: includes draft and hidden)
async function getAllDepartments(req, res) {
  res.send({ departments: await Department.find().sort({ sortOrder: 1 }) });
}

// POST /department  (admin)
async function addDepartment(req, res) {
  res.status(201).send({ data: await Department.create(pick(req.body)) });
}

// PUT /department/:id  (admin)
async function updateDepartment(req, res) {
  const department = await Department.findById(req.params.id);
  if (!department) return res.status(404).send({ message: "Department not found." });

  const update = pick(req.body);
  // Old apps depend on Groceries staying as it is.
  if (
    department.slug === DEFAULT_SLUG &&
    ((update.slug && update.slug !== DEFAULT_SLUG) || (update.status && update.status !== "live"))
  ) {
    return res.status(422).send({ message: "Groceries cannot be renamed in the URL or hidden." });
  }
  department.set(update);
  await department.save();
  res.send({ data: department });
}

// GET /department/:slug/branches?lat=&lng=  (public)
async function getNearbyBranches(req, res) {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  if (req.query.lat === undefined || req.query.lng === undefined ||
      !(Math.abs(lat) <= 90) || !(Math.abs(lng) <= 180)) {
    return res.status(422).send({ message: "A valid location is required." });
  }
  const department = await Department.findOne({ slug: req.params.slug, status: "live" });
  if (!department) return res.status(404).send({ message: "Department not found." });

  const branches = await Branch.aggregate([
    { $geoNear: {
      near: { type: "Point", coordinates: [lng, lat] },
      distanceField: "distance",
      maxDistance: 30000,
      spherical: true,
      query: { departmentId: department._id, status: "approved", acceptingOrders: true },
    } },
    { $match: { $expr: { $lte: ["$distance", { $multiply: ["$deliveryRadiusKm", 1000] }] } } },
    // A suspended vendor takes all its branches offline.
    { $lookup: { from: Vendor.collection.name, localField: "vendorId", foreignField: "_id", as: "vendor" } },
    { $unwind: "$vendor" },
    { $match: { "vendor.status": "approved" } },
    { $limit: 30 },
  ]);
  res.send({ branches });
}

module.exports = {
  getLiveDepartments,
  getAllDepartments,
  addDepartment,
  updateDepartment,
  getNearbyBranches,
};
