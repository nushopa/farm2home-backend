const { Router } = require("express");
const c = require("../controllers/story.controller");
const upload = require("../middleware/upload");
const { authMiddleware } = require("../middleware/authMiddleware");
const requireRole = require("../middleware/requireRole");
const ROLES = require("../constant/roles");

const adminOnly = [authMiddleware, requireRole(ROLES.ADMIN)];
const router = Router();

/**
 * @swagger
 * tags:
 *   - name: Stories
 *     description: Food blog / stories (public read, admin write)
 */

// Admin (declared BEFORE "/:slug" so "admin" isn't treated as a slug)
router.get("/admin/all", ...adminOnly, c.adminListStories);
router.get("/admin/:id", ...adminOnly, c.adminGetStory);
router.post("/", ...adminOnly, upload.array("images", 3), c.createStory);
router.put("/:id", ...adminOnly, upload.array("images", 3), c.updateStory);
router.delete("/:id", ...adminOnly, c.deleteStory);

// Public
router.get("/", c.getStories);
router.get("/:slug", c.getStoryBySlug);

module.exports = router;
