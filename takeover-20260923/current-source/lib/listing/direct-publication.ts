// Reuse only classification and fulfillment settings for this exact company SKU.
// Current form values and current uploaded images always replace the old listing.
import { constants } from "node:fs";
import { lstat, open, readdir } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { PublicationError, uploadPublicationImages, type PublicationImage } from "./publication-adapters.ts";
import type { ListingPayload, TargetConfig } from "./types";

type Row = Record<string, unknown>;
type Platform = "tiktok" | "shein";
export type TemplateIntent = { platform: Platform; storeId: string; companySku: string };
export type PublicationTemplate = TemplateIntent & { officialPayload: Row };
type Uploader = typeof uploadPublicationImages;
const loadedTemplates = new WeakSet<object>();
const LOTUS = "7494550958964049423", YIPANEIMA = "4640053";
const LOTUS_WAREHOUSE_CODES: Record<string, string> = {
  "7647177194612655892": "MA02072", "7647179001883166484": "XUNI", "7626598870478866196": "EZNO3",
};
function fail(message: string): never { throw new PublicationError("blocked", message); }
function object(value: unknown): value is Row { return Boolean(value) && typeof value === "object" && !Array.isArray(value); }
function row(value: unknown, field: string): Row { if (!object(value)) fail(`上架资料缺少${field}，请补充该产品的平台资料。`); return value; }
function rows(value: unknown, field: string): Row[] { if (!Array.isArray(value) || !value.length || !value.every(object)) fail(`上架资料缺少${field}，请补充该产品的平台资料。`); return value; }
function required(value: unknown, field: string): string { if (typeof value !== "string" || !value.trim()) fail(`上架资料缺少${field}，请补充该产品的平台资料。`); return value; }
function identifier(value: unknown, field: string): string | number {
  if ((typeof value === "string" && /^\d{1,30}$/.test(value)) || (typeof value === "number" && Number.isSafeInteger(value) && value > 0)) return value;
  return fail(`上架资料缺少有效${field}，请补充该产品的平台资料。`);
}
function freeze<T>(value: T): T { if (value && typeof value === "object") { Object.values(value).forEach(freeze); Object.freeze(value); } return value; }
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (object(value)) return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}
function validateIntent(intent: TemplateIntent): void {
  if (!((intent.platform === "tiktok" && intent.storeId === LOTUS) || (intent.platform === "shein" && intent.storeId === YIPANEIMA))) fail("该店铺尚未接入发布接口。");
  if (!intent.companySku || intent.companySku.trim() !== intent.companySku || intent.companySku.length > 128) fail("公司 SKU 无效。");
}
function tiktokAttributes(value: unknown): Row[] {
  if (!Array.isArray(value) || !value.every(object)) fail("平台类目属性格式不完整。");
  return value.map((attribute) => ({ id: required(attribute.id, "类目属性编号"), values: rows(attribute.values, "类目属性值").map((item) => {
    if (typeof item.id === "string" && item.id.trim()) return { id: item.id };
    return { name: required(item.name, "类目属性值") };
  }) }));
}
function sheinAttribute(value: unknown): Row {
  const attribute = row(value, "平台属性");
  return { attribute_id: identifier(attribute.attribute_id, "属性编号"), attribute_value_id: identifier(attribute.attribute_value_id, "属性值编号"),
    ...(typeof attribute.attribute_extra_value === "string" ? { attribute_extra_value: attribute.attribute_extra_value } : {}) };
}

// A whitelist keeps stale prices, product IDs, text, images and optional listing
// metadata out of reusable settings. An old approval is not treated as a grant.
function classification(source: Row, platform: Platform): Row {
  const category = identifier(source.category_id, "平台末级类目");
  if (platform === "tiktok") {
    if (source.category_version !== undefined && source.category_version !== "v2") fail("该产品类目版本尚未接入，请补充 v2 类目资料。");
    const skus = rows(source.skus, "SKU 和发货仓");
    if (skus.length !== 1) fail("该产品的历史资料包含多个 SKU，需要补充单 SKU 类目和发货仓资料。");
    const inventory = rows(skus[0].inventory, "发货仓").map((stock) => ({ warehouse_id: required(stock.warehouse_id, "发货仓编号") }));
    const result: Row = { category_id: String(category), ...(source.category_version !== undefined ? { category_version: source.category_version } : {}), inventory };
    if (source.product_attributes !== undefined) {
      result.product_attributes = tiktokAttributes(source.product_attributes);
    }
    if (source.brand_id !== undefined) result.brand_id = required(source.brand_id, "品牌编号");
    if (skus[0].sales_attributes !== undefined) result.sales_attributes = rows(skus[0].sales_attributes, "销售属性").map((attribute) => ({
      id: required(attribute.id, "销售属性编号"),
      ...(typeof attribute.value_id === "string" && attribute.value_id.trim() ? { value_id: attribute.value_id } : { value_name: required(attribute.value_name, "销售属性值") }),
    }));
    return structuredClone(result);
  }
  if (source.is_spu_pic === true) fail("该产品使用 SPU 图片方案，当前单 SKU 表单需要补充对应图片配置。");
  const skcs = rows(source.skc_list, "颜色款式"), skus = skcs.flatMap((skc) => rows(skc.sku_list, "SKU"));
  if (skcs.length !== 1 || skus.length !== 1) fail("该产品的历史资料包含多个款式，需要补充单 SKU 类目和发货仓资料。");
  const sku = skus[0];
  if (![0, 1].includes((source.suit_flag ?? 0) as number) || (skcs[0].shelf_way !== undefined && skcs[0].shelf_way !== 1)) fail("该产品的 SHEIN 套装或上架方式尚未接入，请补充对应配置。");
  if (sku.price_info !== undefined || sku.price_info_list !== undefined || !object(sku.cost_info)) fail("该产品不是已接入的 SHEIN 供货价模式，需补充对应价格字段配置。");
  const imageInfo = rows(row(skcs[0].image_info, "图片类型").image_info_list, "图片类型");
  const imageTypes = Array.from(new Set(imageInfo.map((image) => image.image_type))).sort();
  if (!imageTypes.includes(1) || imageTypes.some((type) => ![1, 2, 5].includes(type as number))) fail("该产品需要额外的色块或详情图片类型，请补充对应图片配置。");
  const stock = rows(sku.stock_info_list, "发货仓").map((item) => ({
    supplier_warehouse_id: required(item.supplier_warehouse_id, "发货仓编号"),
    ...(typeof item.supplier_warehouse_name === "string" ? { supplier_warehouse_name: item.supplier_warehouse_name } : {}),
  }));
  return structuredClone({ category_id: category, product_type_id: identifier(source.product_type_id, "商品类型"),
    product_attribute_list: rows(source.product_attribute_list, "平台类目属性").map(sheinAttribute),
    site_list: rows(source.site_list, "销售站点").map((site) => {
      if (!Array.isArray(site.sub_site_list) || !site.sub_site_list.length || !site.sub_site_list.every((item) => typeof item === "string" && item.trim())) fail("销售子站点格式不完整。");
      return { main_site: required(site.main_site, "销售主站点"), sub_site_list: [...site.sub_site_list] };
    }), suit_flag: source.suit_flag ?? 0,
    sale_attribute: sheinAttribute(skcs[0].sale_attribute),
    sale_attribute_list: rows(sku.sale_attribute_list, "SKU 销售属性").map(sheinAttribute),
    shelf_way: skcs[0].shelf_way ?? 1, stock_info_list: stock, image_types: imageTypes });
}

async function readJson(filename: string): Promise<unknown> {
  const handle = await open(filename, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 1024 * 1024) throw new Error("not a regular template");
    return JSON.parse(await handle.readFile("utf8"));
  } finally { await handle.close(); }
}

export async function loadPublicationTemplate(intent: TemplateIntent): Promise<PublicationTemplate> {
  validateIntent(intent);
  const directories = [...new Set([process.env.OPS_LISTING_TEMPLATES_DIR?.trim(), process.env.OPS_LISTING_APPROVALS_DIR?.trim()].filter((value): value is string => Boolean(value)))];
  for (const directory of directories) {
    let names: string[];
    try {
      const stat = await lstat(directory);
      if (!stat.isDirectory() || stat.isSymbolicLink()) continue;
      names = (await readdir(directory)).filter((name) => name.endsWith(".json")).sort();
    } catch { continue; }
    if (names.length > 1000) fail("产品类目资料过多，需整理后再提交。");
    const matches = new Map<string, Row>();
    let invalid: PublicationError | undefined;
    for (const name of names) {
      let value: unknown; try { value = await readJson(join(directory, name)); } catch { continue; }
      if (!object(value) || value.platform !== intent.platform || value.storeId !== intent.storeId || value.companySku !== intent.companySku) continue;
      try {
        const settings = classification(row(value.officialPayload, "平台类目、发货仓和必填属性"), intent.platform);
        matches.set(canonical(settings), settings);
      } catch (error) { if (error instanceof PublicationError) invalid = error; else throw error; }
    }
    if (matches.size > 1) fail("该公司 SKU 存在不同的平台类目、属性或发货仓配置，需要先选择正确配置。");
    if (matches.size === 1) {
      const template = freeze({ ...intent, officialPayload: matches.values().next().value as Row });
      loadedTemplates.add(template);
      return template;
    }
    if (invalid) throw invalid;
  }
  fail(`公司 SKU ${intent.companySku} 尚缺该店铺的平台末级类目、发货仓和必填属性；请补充一次产品资料，之后可直接上架，无需逐商品审核。`);
}

function quantities(template: PublicationTemplate, payload: ListingPayload, target: TargetConfig): Row[] {
  const settings = template.officialPayload, quantity = Number(target.inventory);
  if (!/^(?:0|[1-9]\d*)$/.test(target.inventory) || !Number.isSafeInteger(quantity)) fail("发布库存必须是非负整数。");
  const stock = rows(settings[template.platform === "tiktok" ? "inventory" : "stock_info_list"], "发货仓");
  const quantityKey = template.platform === "tiktok" ? "quantity" : "inventory_num";
  const warehouseKey = template.platform === "tiktok" ? "warehouse_id" : "supplier_warehouse_id";
  if (new Set(stock.map((item) => item[warehouseKey])).size !== stock.length) fail("发货仓配置重复。");
  if (stock.length === 1) return [{ ...stock[0], [quantityKey]: quantity }];
  // These are existing verified Lotus mappings from the project's publisher.
  // The scalar total never gets copied into every warehouse.
  if (template.platform !== "tiktok") fail("该产品包含多个发货仓，请补充分仓库存，不能把总库存重复分配给各仓。");
  const allocated = stock.map((item) => {
    const code = LOTUS_WAREHOUSE_CODES[String(item.warehouse_id)];
    const snapshots = (payload.product.inventory || []).filter((snapshot) => code && snapshot.warehouseCode === code);
    if (snapshots.length !== 1 || !Number.isSafeInteger(snapshots[0].available) || snapshots[0].available < 0) fail("该产品包含多个发货仓，请重新读取明确的分仓库存后提交。");
    return { ...item, quantity: snapshots[0].available };
  });
  if (allocated.reduce((total, item) => total + item.quantity, 0) !== quantity) fail("填写的发布库存与分仓快照合计不一致，请重新读取库存或补充分仓数量。");
  return allocated;
}

export async function prepareDirectPublication(input: {
  payload: ListingPayload; target: TargetConfig; platform: Platform; files: PublicationImage[]; template?: PublicationTemplate;
}, upload: Uploader = uploadPublicationImages): Promise<{ officialPayload: Row; assetSha256: string[] }> {
  const { payload, target, platform, files } = input;
  const intent = { platform, storeId: target.storeId, companySku: payload.product.companySku };
  const template = input.template ?? await loadPublicationTemplate(intent);
  if (!loadedTemplates.has(template) || template.platform !== platform || template.storeId !== target.storeId || template.companySku !== payload.product.companySku) fail("产品类目资料与当前店铺或公司 SKU 不一致。");
  if (!target.selected || !target.listingSku?.trim() || !/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(target.price) || Number(target.price) <= 0 || target.currency !== "USD") fail("当前上架 SKU、价格或币种无效。");
  const product = payload.product, dimensions = [product.packageLengthCm, product.packageWidthCm, product.packageHeightCm, product.packageWeightG];
  if (!product.title?.trim() || !product.description?.trim() || dimensions.some((value) => typeof value !== "number" || !Number.isFinite(value) || value <= 0)) fail("请补齐标题、描述及包装长宽高和重量。");
  if (!Array.isArray(files) || !files.length || files.length !== payload.assets.length || files.length > 10) fail("图片与当前表单不一致。");
  const imageFiles = files.map((file, index) => {
    const meta = payload.assets[index];
    if (!meta || file.name !== meta.name || file.type !== meta.type || !(file.bytes instanceof Uint8Array) || file.bytes.byteLength !== meta.size) fail("图片与当前表单不一致。");
    return { ...file, bytes: Uint8Array.from(file.bytes), imageType: (meta.role === "main" ? 1 : 2) as 1 | 2 };
  });
  if (payload.assets[0].role !== "main" || payload.assets.filter((asset) => asset.role === "main").length !== 1) fail("请将唯一主图放在第一张。");
  const stock = quantities(template, payload, target), settings = structuredClone(template.officialPayload);
  const assetSha256 = imageFiles.map((file) => createHash("sha256").update(file.bytes).digest("hex"));
  const toUpload: PublicationImage[] = [...imageFiles];
  if (platform === "shein") {
    const types = settings.image_types as number[];
    if (types.includes(2) && imageFiles.length < 2) fail("该 SHEIN 类目需要至少一张细节图，请补充图片。");
    if (types.includes(5)) toUpload.push({ ...imageFiles[0], imageType: 5 });
  }
  const uploaded = await upload({ platform, storeId: target.storeId }, toUpload);
  if (uploaded.length !== toUpload.length || uploaded.some((item, index) => item.name !== toUpload[index].name || item.sha256 !== createHash("sha256").update(toUpload[index].bytes).digest("hex"))) fail("上传图片回执与当前图片不一致，尚未创建商品。");
  if (platform === "tiktok") {
    if (uploaded.some((item) => !item.uri || item.uri.includes("://"))) fail("TikTok 图片上传回执缺少有效 URI。");
    return { assetSha256, officialPayload: {
      save_mode: "LISTING", title: product.title, description: product.description,
      category_id: settings.category_id, ...(settings.category_version !== undefined ? { category_version: settings.category_version } : {}),
      ...(settings.product_attributes !== undefined ? { product_attributes: settings.product_attributes } : {}),
      ...(settings.brand_id !== undefined ? { brand_id: settings.brand_id } : {}),
      main_images: uploaded.map((item) => ({ uri: item.uri })),
      package_dimensions: { length: String(product.packageLengthCm), width: String(product.packageWidthCm), height: String(product.packageHeightCm), unit: "CENTIMETER" },
      package_weight: { value: String(Number(product.packageWeightG) / 1000), unit: "KILOGRAM" },
      external_product_id: product.companySku,
      skus: [{ seller_sku: target.listingSku, external_sku_id: product.companySku, price: { amount: target.price, currency: target.currency }, inventory: stock,
        ...(settings.sales_attributes !== undefined ? { sales_attributes: settings.sales_attributes } : {}) }],
    } };
  }
  if (uploaded.some((item, index) => !item.url || !/^https:\/\//.test(item.url) || item.imageType !== toUpload[index].imageType)) fail("SHEIN 图片上传回执缺少有效 URL 或图片类型。");
  return { assetSha256, officialPayload: {
    category_id: settings.category_id, product_type_id: settings.product_type_id, source_system: "OpenAPI", suit_flag: settings.suit_flag,
    multi_language_name_list: [{ language: "en", name: product.title }], multi_language_desc_list: [{ language: "en", name: product.description }],
    product_attribute_list: settings.product_attribute_list, site_list: settings.site_list, is_spu_pic: false,
    skc_list: [{ supplier_code: target.listingSku, sale_attribute: settings.sale_attribute, shelf_way: settings.shelf_way,
      image_info: { image_info_list: uploaded.map((item, index) => ({ image_sort: index + 1, image_type: item.imageType, image_url: item.url })) },
      sku_list: [{ supplier_sku: target.listingSku, length: String(product.packageLengthCm), width: String(product.packageWidthCm), height: String(product.packageHeightCm), weight: product.packageWeightG,
        sale_attribute_list: settings.sale_attribute_list, cost_info: { cost_price: target.price, currency: target.currency }, stock_info_list: stock }],
    }],
  } };
}
