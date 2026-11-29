const mongoose = require("mongoose");

const AdvertSchema = new mongoose.Schema(
  {
    title: { type: String, required: true },
    imageUrl: { type: String, required: true },
    publicId: { type: String, required: true },
    // "normal"    = banner shown in the storefront carousel
    // "promotion" = popup shown when a customer opens the site; it can be
    //               closed, or tapped to open the product it promotes (if any).
    // Adverts created before this field existed are treated as "normal".
    type: {
      type: String,
      enum: ["normal", "promotion"],
      default: "normal",
      index: true,
    },
    // Promotion adverts: the product a customer lands on when they tap the popup.
    // Optional - a promotion can be any announcement with no product.
    product_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Product",
      default: null,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Advert", AdvertSchema);