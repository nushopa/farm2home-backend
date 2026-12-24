const { Schema, model } = require("mongoose");

const SubCategorySchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    subsubcategories: { type: [String], default: [] },
  },
  { _id: false },
);

const CategorieSchema = new Schema(
  {
    departmentId: {
      type: Schema.Types.ObjectId,
      ref: "Department",
      default: null,
    },
    imageUrl: { type: String, trim: true },
    name: { type: String, required: true, trim: true },
    subcategories: { type: [SubCategorySchema], default: [] },
    isActive: { type: Boolean, default: true },
    sortOrder: { type: Number, default: 0 },
  },
  { timestamps: true },
);

CategorieSchema.index(
  { departmentId: 1, name: 1 },
  { unique: true, collation: { locale: "en", strength: 2 } },
);

module.exports = model("Categorie", CategorieSchema);
