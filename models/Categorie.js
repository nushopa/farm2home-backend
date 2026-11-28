const { Schema, model } = require("mongoose");

const SubCategorySchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    subsubcategories: { type: [String], default: [] },
  },
  { _id: false }
);

const CategorieSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    subcategories: { type: [SubCategorySchema], default: [] },
    isActive: { type: Boolean, default: true },
    sortOrder: { type: Number, default: 0 },
  },
  { timestamps: true }
);

CategorieSchema.index(
  { name: 1 },
  { unique: true, collation: { locale: "en", strength: 2 } }
);

module.exports = model("Categorie", CategorieSchema);