import { PublicationError } from "./publication-adapters.ts";
import type { ApprovedPublicationPlan } from "./publication-plan.ts";

type Row = Record<string, unknown>;
function stop(): never { throw new PublicationError("blocked", "官方提交资料与当前表单的价格、库存、文案或包装不一致，已阻止提交。"); }
function row(value: unknown): Row { if (!value || typeof value !== "object" || Array.isArray(value)) stop(); return value as Row; }
function rows(value: unknown): Row[] { if (!Array.isArray(value) || !value.length) stop(); return value.map(row); }
function decimal(value: unknown): [bigint, bigint] {
  if ((typeof value !== "number" && typeof value !== "string") || (typeof value === "number" && !Number.isFinite(value))) stop();
  const text = String(value);
  if (!/^\d+(?:\.\d{1,8})?$/.test(text) || text.length > 30) stop();
  const [integer, fraction = ""] = text.split(".");
  return [BigInt(integer + fraction), BigInt(10) ** BigInt(fraction.length)];
}
function equal(a: unknown, b: unknown, factor = BigInt(1)): boolean {
  const [an, ad] = decimal(a), [bn, bd] = decimal(b);
  return an * bd * factor === bn * ad;
}
function inventory(items: Row[], quantityKey: string, warehouseKey: string): number {
  let sum = 0;
  const warehouses = new Set<string>();
  for (const item of items) {
    const quantity = item[quantityKey], warehouse = item[warehouseKey];
    if (!Number.isSafeInteger(quantity) || (quantity as number) < 0 || typeof warehouse !== "string" || !warehouse.trim() || warehouses.has(warehouse)) stop();
    warehouses.add(warehouse);
    sum += quantity as number;
    if (!Number.isSafeInteger(sum)) stop();
  }
  return sum;
}
function english(value: unknown): string {
  const matches = rows(value).filter((item) => item.language === "en");
  if (matches.length !== 1 || typeof matches[0].name !== "string") stop();
  return matches[0].name;
}

// Deliberately supports only the unit/price schemas already exercised by the
// project publisher scripts. Unknown alternatives must be reviewed, not guessed.
export function assertOfficialPayloadMatchesBindings(plan: Pick<ApprovedPublicationPlan, "platform" | "listingSku" | "officialPayload" | "formBindings">): void {
  const payload = row(plan.officialPayload), form = plan.formBindings;
  if (plan.platform === "tiktok") {
    const skus = rows(payload.skus);
    if (skus.length !== 1 || skus[0].seller_sku !== plan.listingSku) stop();
    const price = row(skus[0].price), dimensions = row(payload.package_dimensions), weight = row(payload.package_weight);
    if (payload.title !== form.title || payload.description !== form.description || price.currency !== form.currency ||
        !equal(price.amount, form.price) || !equal(inventory(rows(skus[0].inventory), "quantity", "warehouse_id"), form.inventory)) stop();
    if (dimensions.unit !== "CENTIMETER" || !equal(dimensions.length, form.packageLengthCm) ||
        !equal(dimensions.width, form.packageWidthCm) || !equal(dimensions.height, form.packageHeightCm)) stop();
    if (weight.unit !== "KILOGRAM" || !equal(weight.value, form.packageWeightG, BigInt(1000))) stop();
  } else if (plan.platform === "shein") {
    const skcs = rows(payload.skc_list);
    if (skcs.length !== 1) stop();
    const skus = rows(skcs[0].sku_list);
    if (skus.length !== 1 || skus[0].supplier_sku !== plan.listingSku) stop();
    const sku = skus[0], price = row(sku.cost_info);
    if (sku.price_info !== undefined || english(payload.multi_language_name_list) !== form.title ||
        english(payload.multi_language_desc_list) !== form.description || price.currency !== form.currency || !equal(price.cost_price, form.price)) stop();
    if (!equal(inventory(rows(sku.stock_info_list), "inventory_num", "supplier_warehouse_id"), form.inventory) ||
        !equal(sku.length, form.packageLengthCm) || !equal(sku.width, form.packageWidthCm) ||
        !equal(sku.height, form.packageHeightCm) || !equal(sku.weight, form.packageWeightG)) stop();
    // Existing verified SHEIN contract: dimensions are cm and weight is grams.
    if (["length_unit", "width_unit", "height_unit", "weight_unit"].some((key) => sku[key] !== undefined)) stop();
  } else stop();
}
