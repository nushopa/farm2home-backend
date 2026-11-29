const { Router } = require("express");
const {
  uploadAdvert,
  getAdverts,
  editAdvert,
  deleteAdvert
} = require("../controllers/advert.controller");
const upload = require("../middleware/upload");
const { authMiddleware } = require("../middleware/authMiddleware");
const requireRole = require("../middleware/requireRole");
const ROLES = require("../constant/roles");

// Anyone can read adverts (storefront); only admins may change them.
const adminOnly = [authMiddleware, requireRole(ROLES.ADMIN)];

/**
 * @swagger
 * tags:
 *   - name: Adverts
 *     description: Homepage/banner advert management (images hosted on Cloudinary)
 */

const AdvertRoute = (io) => {
  const router = Router();

  /**
   * @swagger
   * /adverts/:
   *   post:
   *     summary: Upload a new advert image
   *     tags: [Adverts]
   *     requestBody:
   *       required: true
   *       content:
   *         multipart/form-data:
   *           schema:
   *             type: object
   *             required: [file, title]
   *             properties:
   *               file: { type: string, format: binary }
   *               title: { type: string }
   *               type: { type: string, enum: [normal, promotion], description: "promotion = popup ad (needs product_id)" }
   *               product_id: { type: string, description: "Required for promotions: the product the popup opens" }
   *     responses:
   *       200: { description: Advert uploaded successfully }
   *       400: { description: Image file or title is required }
   *       500: { description: Error uploading to Cloudinary }
   *   get:
   *     summary: List adverts (optionally only one type)
   *     tags: [Adverts]
   *     parameters:
   *       - in: query
   *         name: type
   *         schema: { type: string, enum: [normal, promotion] }
   *     responses:
   *       200: { description: All adverts, most recent first }
   */
  router.post("/", ...adminOnly, upload.single("file"), (req, res, next) => uploadAdvert(io, req, res, next));
  router.get("/", getAdverts);

  /**
   * @swagger
   * /adverts/{id}:
   *   put:
   *     summary: Edit an advert (title and/or replace image)
   *     tags: [Adverts]
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema: { type: string }
   *     requestBody:
   *       content:
   *         multipart/form-data:
   *           schema:
   *             type: object
   *             properties:
   *               title: { type: string }
   *               file: { type: string, format: binary }
   *               type: { type: string, enum: [normal, promotion] }
   *               product_id: { type: string, description: "Product the promotion opens" }
   *     responses:
   *       200: { description: Advert updated successfully }
   *       404: { description: Advert not found }
   *       500: { description: Error uploading new image }
   *   delete:
   *     summary: Delete an advert
   *     tags: [Adverts]
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema: { type: string }
   *     responses:
   *       200: { description: Advert deleted successfully }
   *       404: { description: Advert not found }
   */
  router.put("/:id", ...adminOnly, upload.single("file"), editAdvert);
  router.delete("/:id", ...adminOnly, deleteAdvert);

  return router;
};

module.exports = AdvertRoute;
