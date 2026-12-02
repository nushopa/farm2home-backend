const { Router } = require("express");
const {
  addToCart,
  getSingleCart,
  deleteFromCart,
  addToQuatity,
  minusToQuatity,
} = require("../controllers/cart.controller");
const { authMiddleware } = require("../middleware/authMiddleware");

const CartRouter = Router();

/**
 * @swagger
 * tags:
 *   - name: Cart
 *     description: Shopping cart operations
 */

/**
 * @swagger
 * /cart/add:
 *   post:
 *     summary: Add a product (and chosen price option) to a customer's cart
 *     tags: [Cart]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [product_id, customer_id]
 *             properties:
 *               product_id: { type: string }
 *               customer_id: { type: string }
 *               price_option_id:
 *                 type: string
 *                 description: Required when the product has price options
 *     responses:
 *       200: { description: Product added to cart }
 *       400: { description: Missing IDs, option required, out of stock, or disabled }
 *       404: { description: Product not found }
 */
CartRouter.post("/add", authMiddleware, addToCart);

/**
 * @swagger
 * /cart/get/{id}:
 *   get:
 *     summary: Get a customer's cart
 *     tags: [Cart]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *         description: customer_id
 *     responses:
 *       200: { description: Cart contents }
 */
CartRouter.get("/get/:id", authMiddleware, getSingleCart);

/**
 * @swagger
 * /cart/inc:
 *   put:
 *     summary: Increment a cart item's quantity
 *     tags: [Cart]
 *     responses:
 *       200: { description: Quantity incremented }
 *       400: { description: Not enough stock, or product disabled }
 *       404: { description: Cart not found }
 * /cart/dec:
 *   put:
 *     summary: Decrement a cart item's quantity (removes item at 1)
 *     tags: [Cart]
 *     responses:
 *       200: { description: Quantity decremented or item removed }
 *       404: { description: Cart not found }
 */
CartRouter.put("/inc", authMiddleware, addToQuatity);
CartRouter.put("/dec", authMiddleware, minusToQuatity);

/**
 * @swagger
 * /cart/delete:
 *   delete:
 *     summary: Remove an item from the cart
 *     tags: [Cart]
 *     responses:
 *       200: { description: Item removed }
 *       404: { description: Cart not found }
 */
CartRouter.delete("/delete", authMiddleware, deleteFromCart);

module.exports = CartRouter;