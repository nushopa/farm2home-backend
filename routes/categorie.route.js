const { Router } = require("express");
const {
  addCategorie,
  updateCategorie,
  removeCategorie,
  getCategories,
  getAllCategories,
  reorderCategories,
} = require("../controllers/categorie.controller");
const { authMiddleware } = require("../middleware/authMiddleware");
const requireRole = require("../middleware/requireRole");
const ROLES = require("../constant/roles");

// Everything that changes categories (or shows hidden ones) is admin-only.
const adminOnly = [authMiddleware, requireRole(ROLES.ADMIN)];

const CategorieRouter = Router();

/**
 * @swagger
 * tags:
 *   - name: Categories
 *     description: Product category tree
 */

/**
 * @swagger
 * /category/add:
 *   post:
 *     summary: Add a category
 *     tags: [Categories]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [cat]
 *             properties:
 *               cat: { type: string }
 *     responses:
 *       201: { description: Category created }
 */
CategorieRouter.post("/add", ...adminOnly, addCategorie);

/**
 * @swagger
 * /category/get:
 *   get:
 *     summary: Get the full category/subcategory tree
 *     tags: [Categories]
 *     responses:
 *       200: { description: Category tree }
 */
CategorieRouter.get("/get", getCategories);

/**
 * @swagger
 * /category/delete:
 *   delete:
 *     summary: Delete a category by ID
 *     tags: [Categories]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [id]
 *             properties:
 *               id: { type: string }
 *     responses:
 *       200: { description: Category deleted }
 */
CategorieRouter.delete("/delete", ...adminOnly, removeCategorie);
CategorieRouter.delete("/delete/:id", ...adminOnly, removeCategorie);

/**
 * @swagger
 * /category/admin/all:
 *   get:
 *     summary: Admin - every category, including hidden ones
 *     tags: [Categories]
 *     responses:
 *       200: { description: All categories }
 */
CategorieRouter.get("/admin/all", ...adminOnly, getAllCategories);

/**
 * @swagger
 * /category/reorder:
 *   put:
 *     summary: Admin - save the order categories appear to customers
 *     tags: [Categories]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [ids]
 *             properties:
 *               department: { type: string }
 *               ids:
 *                 type: array
 *                 items: { type: string }
 *     responses:
 *       200: { description: Categories reordered }
 */
CategorieRouter.put("/reorder", ...adminOnly, reorderCategories);

/**
 * @swagger
 * /category/update/{id}:
 *   put:
 *     summary: Admin - rename, edit sub-categories, show or hide a category
 *     tags: [Categories]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name: { type: string }
 *               isActive: { type: boolean }
 *               subcategories: { type: array, items: { type: object } }
 *     responses:
 *       200: { description: Category updated }
 */
CategorieRouter.put("/update/:id", ...adminOnly, updateCategorie);

module.exports = CategorieRouter;
