const { Schema, model } = require("mongoose");

const StorySchema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 120 },
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      index: true,
    },
    excerpt: { 
        type: String, 
        required: true, trim: true, maxlength: 300 }, // meta description + card text
    content: { type: String, required: true }, // Markdown
    coverImage: {
      url: String,
      publicId: String,
      alt: String,
    },
    images: {
      type: [{ url: String, publicId: String, alt: String }],
      default: [],
      validate: [(images) => images.length <= 3, "A story can have at most 3 images"],
    },
    ingredientListId: {
      type: Schema.Types.ObjectId,
      ref: "IngredientList",
      default: null,
    },
    tags: [{ type: String, lowercase: true, trim: true }],
    metaTitle: { type: String, trim: true, maxlength: 70 },
    metaDescription: { type: String, trim: true, maxlength: 160 },
    authorName: { type: String, default: "Nushopa Team" },
    createdBy: { type: Schema.Types.ObjectId },
    status: {
      type: String,
      enum: ["draft", "published"],
      default: "draft",
      index: true,
    },
    publishedAt: { type: Date, default: null, index: true },
    readingTime: { type: Number, default: 1 }, // minutes
  },
  { timestamps: true },
);

module.exports = model("Story", StorySchema);
