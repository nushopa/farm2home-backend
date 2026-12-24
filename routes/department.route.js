const { Router } = require("express");
const {
  getLiveDepartments,
  getAllDepartments,
  addDepartment,
  updateDepartment,
  getNearbyBranches,
} = require("../controllers/department.controller");
const { authMiddleware } = require("../middleware/authMiddleware");
const requireRole = require("../middleware/requireRole");
const ROLES = require("../constant/roles");
const wrap = require("../lib/util/asyncRoute");

const adminOnly = [authMiddleware, requireRole(ROLES.ADMIN)];
const router = Router();

router.get("/", wrap(getLiveDepartments));
router.get("/all", ...adminOnly, wrap(getAllDepartments));
router.post("/", ...adminOnly, wrap(addDepartment));
router.put("/:id", ...adminOnly, wrap(updateDepartment));
router.get("/:slug/branches", wrap(getNearbyBranches));

module.exports = router;
