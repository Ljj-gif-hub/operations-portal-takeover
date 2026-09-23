import { createCipheriv, createHash } from "node:crypto";
import cache from "@/app/data/listing_product_cache.json";
import type { InventorySnapshot, ProductDraft } from "./types";

const BASE_URL = "https://openapi.lingxing.com";

export class ProductLookupError extends Error {
  status: number;

  constructor(message: string, status = 500) {
    super(message);
    this.name = "ProductLookupError";
    this.status = status;
  }
}

function environment(name: string): string {
  return typeof process !== "undefined" ? (process.env[name] || "").trim() : "";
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
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await response.text();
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
    const value = Number(data[key]);
    if (Number.isFinite(value) && value > 0) return value;
  }
  return undefined;
}

function productRecord(value: unknown, requestedSku: string): Record<string, unknown> {
  if (Array.isArray(value)) {
    return record(value.find((item) => stringValue(record(item), ["sku", "local_sku"]) === requestedSku) || value[0]);
  }
  const root = record(value);
  for (const key of ["list", "records", "items"]) {
    if (Array.isArray(root[key])) return productRecord(root[key], requestedSku);
  }
  return root;
}

function inventoryRows(data: Record<string, unknown>, fetchedAt: string): InventorySnapshot[] {
  const candidates = [data.inventory_list, data.inventoryList, data.warehouse_list, data.warehouseList];
  const rows = candidates.find(Array.isArray) as unknown[] | undefined;
  if (!rows) return [];
  return rows.flatMap((row) => {
    const item = record(row);
    const available = Number(item.available ?? item.available_quantity ?? item.quantity ?? item.stock);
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
  const warnings: string[] = [];
  if (!inventory.length) warnings.push("领星 productInfo 未返回仓库库存；请从库存后台重新读取后再填写发布库存。");

  return {
    companySku: stringValue(data, ["sku", "local_sku", "company_sku"]) || requestedSku,
    productName,
    source: "lingxing",
    sourceLabel: "领星 OpenAPI",
    fetchedAt,
    msku: stringValue(data, ["msku", "seller_sku", "platform_sku"]),
    costCny: numberValue(data, ["purchase_price", "purchasePrice", "cost_price", "costPrice"]),
    title: stringValue(data, ["product_name_en", "english_name", "title_en"]) || "",
    description: stringValue(data, ["product_description_en", "description_en", "description"]) || "",
    packageLengthCm: numberValue(data, ["cg_package_length", "package_length", "packageLength"]),
    packageWidthCm: numberValue(data, ["cg_package_width", "package_width", "packageWidth"]),
    packageHeightCm: numberValue(data, ["cg_package_height", "package_height", "packageHeight"]),
    packageWeightG: numberValue(data, ["cg_package_weight", "package_weight_g", "packageWeightG", "gross_weight"]),
    inventory,
    warnings,
  };
}

async function lookupLive(companySku: string): Promise<ProductDraft> {
  const appId = environment("LX_APP_ID");
  const appSecret = environment("LX_APP_SECRET");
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
    throw new ProductLookupError(`领星未返回有效商品：${String(result.message || result.msg || "未知错误")}`, 502);
  }
  const data = result.data;
  if (!data || (Array.isArray(data) && !data.length)) throw new ProductLookupError(`领星中没有找到 ${companySku}。`, 404);
  return normalizeProduct(data, companySku);
}

type CachedProduct = Omit<ProductDraft, "source"> & { source: "workspace-cache" };

function cachedProduct(companySku: string): ProductDraft | undefined {
  const records = cache.records as Record<string, CachedProduct>;
  const cached = records[companySku];
  return cached ? structuredClone(cached) : undefined;
}

export async function lookupProduct(companySkuInput: string): Promise<ProductDraft> {
  const companySku = companySkuInput.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9._-]{2,63}$/.test(companySku)) {
    throw new ProductLookupError("公司 SKU 格式不正确。", 400);
  }

  if (environment("LX_APP_ID") && environment("LX_APP_SECRET")) {
    try {
      return await lookupLive(companySku);
    } catch (error) {
      const cached = cachedProduct(companySku);
      if (cached) {
        cached.warnings = [
          `领星实时查询失败，已回退到核验缓存：${error instanceof Error ? error.message : "未知错误"}`,
          ...(cached.warnings || []),
        ];
        return cached;
      }
      throw error;
    }
  }

  const cached = cachedProduct(companySku);
  if (cached) return cached;
  throw new ProductLookupError(
    `领星接口尚未配置，且没有 ${companySku} 的核验缓存。请在服务端配置 LX_APP_ID 和 LX_APP_SECRET。`,
    503,
  );
}

