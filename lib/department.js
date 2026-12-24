const Department = require("../models/Department");

const DEFAULT_SLUG = "groceries";

function notFound() {
  const error = new Error("Department not found.");
  error.status = 404;
  return error;
}

// Turns ?department=<slug> into a database filter.
// Old apps send nothing and get Groceries. Before the migration has run there
// is no live Groceries department, so nothing is filtered.
async function resolveDepartment(slug, { admin = false } = {}) {
  const wanted = String(slug || DEFAULT_SLUG).toLowerCase();
  if (wanted === "all") return { filter: {}, department: null };

  const department = await Department.findOne(
    admin ? { slug: wanted } : { slug: wanted, status: "live" },
  );
  if (department) return { filter: { departmentId: department._id }, department };
  if (wanted === DEFAULT_SLUG) return { filter: {}, department: null };
  throw notFound();
}

// departmentId and categoryId for a product being saved.
async function placeProduct(slug, categoryName, currentDepartmentId) {
  const Categorie = require("../models/Categorie");
  let departmentId = currentDepartmentId;
  if (slug || !departmentId) {
    const { department } = await resolveDepartment(slug, { admin: true });
    departmentId = department?._id;
  }
  if (!departmentId) return {};
  const category = await Categorie.findOne({ departmentId, name: categoryName });
  return { departmentId, categoryId: category?._id ?? null };
}

module.exports = { DEFAULT_SLUG, resolveDepartment, placeProduct };
