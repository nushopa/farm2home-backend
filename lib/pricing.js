const { parseWeightFromLabel, DEFAULT_PACKAGE_WEIGHT_KG } = require("./shipping");

function weightOf(product, option) {
  const explicit = Number(option?.weight_kg);
  if (Number.isFinite(explicit) && explicit > 0) return explicit;
  const productWeight = Number(product?.weight_kg);
  if (Number.isFinite(productWeight) && productWeight > 0) return productWeight;
  return (
    parseWeightFromLabel(option?.label) ||
    parseWeightFromLabel(product?.product_name) ||
    DEFAULT_PACKAGE_WEIGHT_KG
  );
}

// The price, stock units, and shipping weight of one cart line.
function priceOf(product, optionId) {
  if (!product.price_options?.length) {
    return {
      price: product.product_price,
      units: 1,
      weightKg: weightOf(product, null),
    };
  }
  const option = product.price_options.id(optionId);
  if (!option) {
    const error = new Error(
      `Please remove ${product.product_name} from your cart and choose a size again.`,
    );
    error.status = 422;
    error.isValidation = true;
    throw error;
  }
  return {
    price: option.price,
    units: option.units ?? 1,
    weightKg: weightOf(product, option),
    label: option.label,
    optionId: option._id,
  };
}

module.exports = { priceOf, weightOf };
