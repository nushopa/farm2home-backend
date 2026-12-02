const { Router } = require("express");
const {
  getAllProduct,
  getSingleProduct,
  addProduct,
  removeProduct,
  updateProduct,
  toggleStock,
  toggleDisabled,
  getProductCount,
} = require("../controllers/product.controller");
const { authMiddleware } = require("../middleware/authMiddleware");
const requireRole = require("../middleware/requireRole");
const ROLES = require("../constant/roles");

/**
 * @swagger
 * tags:
 *   - name: Products
 *     description: Product catalog management
 */

const ProductRouter = (io) => {
  const router = Router();
  const adminOnly = [authMiddleware, requireRole(ROLES.ADMIN)];

  /**
   * @swagger
   * /product:
   *   get:
   *     summary: List products (paginated, optionally filtered by category)
   *     tags: [Products]
   *     parameters:
   *       - in: query
   *         name: q
   *         schema: { type: string }
   *       - in: query
   *         name: page
   *         schema: { type: integer, default: 1 }
   *       - in: query
   *         name: limit
   *         schema: { type: integer, default: 50 }
   *     responses:
   *       200: { description: Paginated product list }
   *   post:
   *     summary: Add a new product (admin). Accepts optional price_options.
   *     tags: [Products]
   *     responses:
   *       201: { description: Product created }
   *       400: { description: Missing or invalid fields }
   *   put:
   *     summary: Update a product (admin). price_options replaces existing options.
   *     tags: [Products]
   *     responses:
   *       200: { description: Product updated }
   *       404: { description: Product not found }
   */
  router.get("/", getAllProduct);
  router.post("/", ...adminOnly, (req, res, next) => addProduct(io, req, res, next));
  router.put("/", ...adminOnly, updateProduct);

  /**
   * @swagger
   * /product/count:
   *   get:
   *     summary: Total number of products
   *     tags: [Products]
   *     responses:
   *       200: { description: Total product count }
   */
  router.get("/count", getProductCount);

  /**
   * @swagger
   * /product/stock:
   *   patch:
   *     summary: Toggle a product's out_of_stock flag (admin)
   *     tags: [Products]
   *     responses:
   *       200: { description: Stock flag updated }
   */
  router.patch("/stock", ...adminOnly, toggleStock);

  /**
   * @swagger
   * /product/disable:
   *   patch:
   *     summary: Disable / re-enable ordering for one product (admin only)
   *     tags: [Products]
   *     responses:
   *       200: { description: Product updated }
   */
  router.patch("/disable", ...adminOnly, toggleDisabled);

  /**
   * @swagger
   * /product/{id}:
   *   get:
   *     summary: Get a single product by ID
   *     tags: [Products]
   *     responses:
   *       200: { description: Product found }
   *   delete:
   *     summary: Delete a product (admin), also purges it from carts
   *     tags: [Products]
   *     responses:
   *       200: { description: Product deleted }
   */
  router.get("/:id", getSingleProduct);
  router.delete("/:id", ...adminOnly, removeProduct);

  return router;
};

module.exports = ProductRouter;