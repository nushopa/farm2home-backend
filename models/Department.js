const { Schema, model } = require("mongoose");

const DepartmentSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      match: /^[a-z0-9-]+$/,
    },
    imageUrl: { type: String, trim: true },
    status: {
      type: String,
      enum: ["draft", "live", "hidden"],
      default: "draft",
    },
    sortOrder: { type: Number, default: 0 },
    usesBranchPicker: { type: Boolean, default: false },
    tracksStock: { type: Boolean, default: true },
    needsPrescription: { type: Boolean, default: false },
    minOrder: { type: Number, default: 5000, min: 0 },
  },
  { timestamps: true },
);

module.exports = model("Department", DepartmentSchema);
