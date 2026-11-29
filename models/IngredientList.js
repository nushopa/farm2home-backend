const { Schema, model } = require("mongoose");

/**
 * A suggested cooking / ingredient list an admin builds from products
 * (e.g. "Jollof rice for 4"). Customers can add the whole list to their cart
 * in one tap and then adjust the quantities there.
 */
const IngredientItemSchema = new Schema(
  {
    product_id: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    quantity: { type: Number, required: true, min: 1, max: 99, default: 1 },
  },
  { _id: false },
);

const IngredientListSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    description: { type: String, trim: true, maxlength: 500, default: "" },
    items: { type: [IngredientItemSchema], default: [] },
    // Inactive lists are drafts: visible to admins only.
    is_active: { type: Boolean, default: true, index: true },
    created_by: { type: Schema.Types.ObjectId, ref: "Customer", default: null },
  },
  { timestamps: true },
);

module.exports = model("IngredientList", IngredientListSchema);
