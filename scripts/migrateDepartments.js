
require("dotenv").config({
  path: process.env.NODE_ENV === "production" ? ".env.production" : ".env",
});
const mongoose = require("mongoose");
const connectDB = require("../config/db");
const Department = require("../models/Department");
const Vendor = require("../models/Vendor");
const Branch = require("../models/Branch");
const Categorie = require("../models/Categorie");
const Product = require("../models/Product");

const upsert = (Model, find, data) =>
  Model.findOneAndUpdate(find, { $setOnInsert: data }, { upsert: true, new: true });

(async () => {
  await connectDB();
  // Stays "draft" until everything is tagged, so the shop never looks empty.
  const department = await upsert(Department, { slug: "groceries" }, { name: "Groceries" });
  const vendor = await upsert(Vendor, { slug: "nushopa" }, { name: "Nushopa", status: "approved" });

  await Categorie.collection.dropIndex("name_1").catch((error) => {
    if (error.codeName !== "IndexNotFound") throw error;
  });
  await Categorie.updateMany({ departmentId: null }, { departmentId: department._id });

  for await (const category of Categorie.find({ departmentId: department._id })) {
    await Product.updateMany(
      { product_cat: category.name, categoryId: null },
      { categoryId: category._id },
    );
  }
  await Product.updateMany({ departmentId: null }, { departmentId: department._id });
  await Product.updateMany({ vendorId: null }, { vendorId: vendor._id });

  await Promise.all([Department, Vendor, Branch, Categorie, Product].map((M) => M.createIndexes()));
  await Department.updateOne({ _id: department._id }, { status: "live" });

  console.log("Done. Products in Groceries:",
    await Product.countDocuments({ departmentId: department._id }));
  await mongoose.disconnect();
})().catch(async (error) => {
  console.error(error);
  await mongoose.disconnect();
  process.exit(1);
});
