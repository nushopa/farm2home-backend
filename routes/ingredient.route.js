const { Router } = require("express");
const rateLimit = require("express-rate-limit");
const ctrl = require("../controllers/ingredient.controller");
const { authMiddleware } = require("../middleware/authMiddleware");
const requireRole = require("../middleware/requireRole");
const ROLES = require("../constant/roles");

/**
 * @swagger
 * tags:
 *   - name: Ingredients
 *     description: Suggested cooking / ingredient lists (admin-managed)
 */
const IngredientRouter = () => {
  const router = Router();
  const adminOnly = [authMiddleware, requireRole(ROLES.ADMIN)];

  // Every assistant message costs an AI request, so cap how fast one customer
  // can send them.
  const assistantLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 12,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => String(req.userId || req.ip),
    message: { message: "You're sending messages too fast. Wait a moment and try again." },
  });

  /**
   * @swagger
   * /ingredients:
   *   get:
   *     summary: Active ingredient lists for customers (public)
   *     tags: [Ingredients]
   *     responses:
   *       200: { description: "{ lists: [...] }" }
   *   post:
   *     summary: Create an ingredient list (admin)
   *     tags: [Ingredients]
   *     requestBody:
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [name]
   *             properties:
   *               name: { type: string }
   *               description: { type: string }
   *               is_active: { type: boolean }
   *               items:
   *                 type: array
   *                 items:
   *                   type: object
   *                   properties:
   *                     product_id: { type: string }
   *                     quantity: { type: integer }
   *     responses:
   *       201: { description: Created }
   */
  router.get("/", ctrl.listActive);
  router.post("/", ...adminOnly, ctrl.create);

  /**
   * @swagger
   * /ingredients/assistant:
   *   post:
   *     summary: Chat with the cooking assistant (customer)
   *     description: Send the conversation so far; get back a reply and, when ready, a suggested ingredient list built from products in the store.
   *     tags: [Ingredients]
   *     requestBody:
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [messages]
   *             properties:
   *               messages:
   *                 type: array
   *                 items:
   *                   type: object
   *                   properties:
   *                     role: { type: string, enum: [user, assistant] }
   *                     content: { type: string }
   *     responses:
   *       200: { description: "{ reply, proposal: null | { title, items, estimated_total } }" }
   * /ingredients/assistant/add-to-cart:
   *   post:
   *     summary: Customer taps Continue on an assistant list - add it to their cart
   *     tags: [Ingredients]
   */
  // Declared before "/:id" routes so "assistant" is never read as a list id.
  router.post("/assistant", authMiddleware, assistantLimiter, ctrl.assistant);
  router.post("/assistant/add-to-cart", authMiddleware, ctrl.assistantAddToCart);

  // Admin views (must be declared before "/:id").
  router.get("/admin/all", ...adminOnly, ctrl.adminList);
  router.get("/admin/:id", ...adminOnly, ctrl.adminGet);

  /**
   * @swagger
   * /ingredients/{id}:
   *   get:
   *     summary: One active ingredient list (public)
   *     tags: [Ingredients]
   *   put:
   *     summary: Update name / description / active flag / items (admin)
   *     tags: [Ingredients]
   *   delete:
   *     summary: Delete the entire list (admin)
   *     tags: [Ingredients]
   * /ingredients/{id}/items:
   *   post:
   *     summary: Add a product to the list (admin)
   *     tags: [Ingredients]
   * /ingredients/{id}/items/{productId}:
   *   patch:
   *     summary: Change an item's quantity (admin)
   *     tags: [Ingredients]
   *   delete:
   *     summary: Remove one item from the list (admin)
   *     tags: [Ingredients]
   * /ingredients/{id}/add-to-cart:
   *   post:
   *     summary: Customer taps Continue - add the whole list to their cart
   *     tags: [Ingredients]
   */
  router.get("/:id", ctrl.getActive);
  router.put("/:id", ...adminOnly, ctrl.update);
  router.delete("/:id", ...adminOnly, ctrl.remove);
  router.post("/:id/items", ...adminOnly, ctrl.addItem);
  router.patch("/:id/items/:productId", ...adminOnly, ctrl.updateItem);
  router.delete("/:id/items/:productId", ...adminOnly, ctrl.removeItem);
  router.post("/:id/add-to-cart", authMiddleware, ctrl.addToCart);

  return router;
};

module.exports = IngredientRouter;
