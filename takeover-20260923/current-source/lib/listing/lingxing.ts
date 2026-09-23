import { createCipheriv, createHash } from "node:crypto";
import cache from "@/app/data/listing_product_cache.json";
import { credential } from "./credentials";
import type { InventorySnapshot, ProductDraft } from "./types";

const BASE_URL = "https://openapi.lingxing.com";
// Verified pilot mapping documented in work/meli-listing-update/dashboard/README.md.
// Do not infer a platform SKU from an unrecognized company SKU.
const VERIFIED_LISTING_SKU_ALIASES: Readonly<Record<string, string>> = {
  "HO-SNX-03-2PCS": "ZZ0064",
};

export class ProductLookupError extends Error {
  status: number;

  constructor(message: string, status = 500) {
    super(message);
    this.name = "ProductLookupError";
    this.status = status;
  }
}

function compact(value: unknown): string {
  return typeof value === "object" && value !== null ? JSON.stringify(value) : String(value);
}

function sign(appId: string, params: Record<string, string>, body: Record<string, unknown>): string {
  const merged: Record<string, unknown> = { ...params, ...body };
  const source = Object.keys(merged)
    .sort()
    .filter((key) => merged[key] !== "")
    .map((key) => `${key}=${compact(merged[key])}`)
    .join("&");
  const digest = createHash("md5").update(source).digest("hex").toUpperCase();
  const key = Buffer.from(appId, "utf8");
  if (key.length !== 16) throw new ProductLookupError("领星 LX_APP_ID 长度不符合 AES-128 签名要求。", 503);
  const cipher = createCipheriv("aes-128-ecb", key, null);
  cipher.setAutoPadding(true);
  return Buffer.concat([cipher.update(digest, "utf8"), cipher.final()]).toString("base64");
}

async function post(path: string, params: Record<string, string>, body: Record<string, unknown>) {
  const url = new URL(path, BASE_URL);
  Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, value));
  let response: Response;
  let text: string;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
      cache: "no-store",
      redirect: "error",
    });
    text = await response.text();
  } catch {
    // Fetch errors may contain the URL, including appSecret/access_token.
    throw new ProductLookupError("领星网络请求失败或超时，请稍后重试。", 502);
  }
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new ProductLookupError(`领星返回了无法解析的响应（HTTP ${response.status}）。`, 502);
  }
  if (!response.ok) throw new ProductLookupError(`领星请求失败（HTTP ${response.status}）。`, 502);
  return payload as Record<string, unknown>;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function stringValue(data: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = data[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return undefined;
}

function numberValue(data: Record<string, unknown>, keys: string[]): number | undefined {
  for (const key of keys) {
    const raw = data[key];
    if (typeof raw !== "number" && typeof raw !== "string") continue;
    const value = Number(raw);
    if (Number.isFinite(value) && value > 0) return value;
  }
  return undefined;
}

function productRecord(value: unknown, requestedSku: string): Record<string, unknown> {
  const root = record(value);
  const wrapped = [root.list, root.records, root.items].find(Array.isArray);
  const rows = Array.isArray(value) ? value : wrapped || [root];
  const matched = rows.map(record).filter((item) => {
    const identities = ["sku", "local_sku", "company_sku"]
      .map((key) => stringValue(item, [key])?.toUpperCase())
      .filter((sku): sku is string => Boolean(sku));
    return identities.length > 0 && identities.every((sku) => sku === requestedSku);
  });
  if (matched.length === 0) {
    throw new ProductLookupError(`领星未返回与 ${requestedSku} 精确匹配的商品。`, 404);
  }
  if (matched.length !== 1) {
    throw new ProductLookupError("领星返回多个相同 SKU 的商品，请先核实主数据。", 502);
  }
  return matched[0];
}

function inventoryRows(data: Record<string, unknown>, fetchedAt: string): InventorySnapshot[] {
  const candidates = [data.inventory_list, data.inventoryList, data.warehouse_list, data.warehouseList];
  const rows = candidates.find(Array.isArray) as unknown[] | undefined;
  if (!rows) return [];
  return rows.flatMap((row) => {
    const item = record(row);
    const quantity = item.available ?? item.available_quantity ?? item.quantity ?? item.stock;
    if (quantity === undefined || quantity === null || (typeof quantity === "string" && !quantity.trim())) return [];
    const available = Number(quantity);
    if (!Number.isFinite(available)) return [];
    return [{
      warehouseCode: stringValue(item, ["warehouse_code", "warehouseCode", "code"]) || "UNKNOWN",
      warehouseName: stringValue(item, ["warehouse_name", "warehouseName", "name"]) || "领星仓库",
      available,
      fetchedAt,
    }];
  });
}

function normalizeProduct(raw: unknown, requestedSku: string): ProductDraft {
  const data = productRecord(raw, requestedSku);
  const fetchedAt = new Date().toISOString();
  const productName = stringValue(data, ["product_name", "productName", "name"]) || requestedSku;
  const inventory = inventoryRows(data, fetchedAt);
  // productInfo documents single-item gross weight in grams. Net weight and
  // carton weight (kg) describe different quantities and cannot replace it.
  // https://apidoc.lingxing.com/docs/Product/ProductDetails.md
  const packageWeightG = numberValue(data, [
    "cg_product_gross_weight", "cg_package_weight", "package_weight_g", "packageWeightG", "gross_weight",
  ]);
  const warnings: string[] = [];
  if (!inventory.length) warnings.push("领星 productInfo 未返回仓库库存；请从库存后台重新读取后再填写发布库存。");
  if (packageWeightG === undefined) warnings.push("领星未返回有效的单品毛重（g）；净重或整箱重量不能作为发货重量，请填写含包装的单品重量。");
  const apiMsku = stringValue(data, ["msku", "seller_sku", "platform_sku"]);
  const verifiedAlias = VERIFIED_LISTING_SKU_ALIASES[requestedSku];
  const conflictingMapping = Boolean(apiMsku && verifiedAlias && apiMsku !== verifiedAlias);
  if (conflictingMapping) warnings.push("领星返回的 MSKU 与已核验映射不一致，已留空平台 SKU，请核实后再填写。");
  else if (!apiMsku && verifiedAlias) warnings.push(`领星未返回 MSKU；采用已核验的试点映射 ${requestedSku} → ${verifiedAlias}，其他店铺仍需预检确认。`);
  else if (!apiMsku) warnings.push("领星未返回 MSKU，且没有已核验的公司 SKU → 平台 SKU 映射；平台 SKU 保持空白。");

  return {
    companySku: requestedSku,
    productName,
    source: "lingxing",
    sourceLabel: "领星 OpenAPI",
    fetchedAt,
    msku: conflictingMapping ? undefined : apiMsku || verifiedAlias,
    costCny: numberValue(data, ["cg_price", "purchase_price", "purchasePrice", "cost_price", "costPrice"]),
    title: stringValue(data, ["product_name_en", "english_name", "title_en"]) || "",
    description: stringValue(data, ["product_description_en", "description_en", "description"]) || "",
    packageLengthCm: numberValue(data, ["cg_package_length", "package_length", "packageLength"]),
    packageWidthCm: numberValue(data, ["cg_package_width", "package_width", "packageWidth"]),
    packageHeightCm: numberValue(data, ["cg_package_height", "package_height", "packageHeight"]),
    packageWeightG,
    inventory,
    warnings,
  };
}

async function lookupLive(companySku: string, appId: string, appSecret: string): Promise<ProductDraft> {
  if (!appId || !appSecret) throw new ProductLookupError("领星 OpenAPI 尚未配置。", 503);

  const auth = await post(
    "/api/auth-server/oauth/access-token",
    { appId, appSecret },
    {},
  );
  const authData = record(auth.data);
  const token = stringValue(authData, ["access_token", "accessToken"]);
  if (!token) throw new ProductLookupError("领星授权失败，未返回 access token。", 502);

  const body = { sku: companySku };
  const params: Record<string, string> = {
    access_token: token,
    app_key: appId,
    timestamp: String(Math.floor(Date.now() / 1000)),
  };
  params.sign = sign(appId, params, body);
  const result = await post("/erp/sc/routing/data/local_inventory/productInfo", params, body);
  if (![0, "0"].includes(result.code as 0 | "0")) {
    // Provider messages may echo credentials; never return them to the browser.
    throw new ProductLookupError("领星商品查询未成功，请检查接口授权或稍后重试。", 502);
  }
  const data = result.data;
  if (!data || (Array.isArray(data) && !data.length)) throw new ProductLookupError(`领星中没有找到 ${companySku}。`, 404);
  return normalizeProduct(data, companySku);
}

type CachedProduct = Omit<ProductDraft, "source"> & { source: "workspace-cache" };

function cachedProduct(companySku: string): ProductDraft | undefined {
  const records = cache.records as Record<string, CachedProduct>;
  const cached = records[companySku];
  if (!cached || cached.companySku?.trim().toUpperCase() !== companySku) return undefined;
  return { ...structuredClone(cached), source: "workspace-cache", sourceLabel: "核验缓存（非实时）" };
}

export async function lookupProduct(companySkuInput: string): Promise<ProductDraft> {
  const companySku = companySkuInput.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9._-]{2,63}$/.test(companySku)) {
    throw new ProductLookupError("公司 SKU 格式不正确。", 400);
  }

  const appId = credential("LX_APP_ID");
  const appSecret = credential("LX_APP_SECRET");
  if (appId && appSecret) {
    try {
      return await lookupLive(companySku, appId, appSecret);
    } catch (error) {
      const cached = cachedProduct(companySku);
      if (cached) {
        cached.warnings = [
          "领星实时查询失败，已回退到核验缓存；数据时间保持为原核验时间，请勿视为实时库存。",
          ...(cached.warnings || []),
        ];
        return cached;
      }
      if (error instanceof ProductLookupError) throw error;
      throw new ProductLookupError("领星商品查询失败，请稍后重试。", 502);
    }
  }

  const cached = cachedProduct(companySku);
  if (cached) {
    cached.warnings = ["领星凭据未配置或只读凭据文件不可用，当前使用核验缓存（非实时）。", ...(cached.warnings || [])];
    return cached;
  }
  throw new ProductLookupError(
    `领星凭据未配置或不可读取，且没有 ${companySku} 的核验缓存。请配置 LX_APP_ID_FILE 和 LX_APP_SECRET_FILE（也兼容同名环境变量）。`,
    503,
  );
}
