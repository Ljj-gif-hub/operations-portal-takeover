import { createHmac, randomBytes } from "node:crypto";
import { credential } from "./credentials.ts";
import type { ChannelPreflightResult, ListingConnection, ListingPayload, ValidationIssue } from "./types";

const LOTUS_STORE_ID = "7494550958964049423";
const YIPANEIMA_STORE_ID = "4640053";
const TIKTOK_ORIGIN = "https://open-api.tiktokglobalshop.com";
const SHEIN_ORIGIN = "https://openapi.sheincorp.cn";
const MAX_PAGES = 20;
type JsonObject = Record<string, unknown>;

// Only messages created here may reach the UI. Transport errors can contain URLs or secrets.
class PreflightError extends Error {}
function blocked(message: string): never { throw new PreflightError(message); }
function object(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function record(value: unknown, message = "平台返回结构不完整，预检已阻止。"): JsonObject {
  if (!object(value)) blocked(message);
  return value;
}

function endpoint(path: string, environmentName: string, origin: string): URL {
  let base: URL;
  try { base = new URL(process.env[environmentName]?.trim() || origin); }
  catch { return blocked("平台 API 地址配置无效。"); }
  if (base.origin !== origin || base.username || base.password || base.pathname !== "/" || base.search || base.hash) {
    blocked("只读预检仅允许指定的官方 HTTPS API 地址。");
  }
  return new URL(path, base);
}

async function fetchJson(url: URL, init: RequestInit, deadline: number): Promise<JsonObject> {
  const remaining = deadline - Date.now();
  if (remaining <= 0) blocked("只读预检超时，未能确认结果。");
  try {
    const response = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(Math.min(15_000, remaining)) });
    if (!response.ok) blocked("官方 API 请求失败，未能确认结果。");
    return record(await response.json());
  } catch (error) {
    if (error instanceof PreflightError) throw error;
    return blocked("只读预检连接失败或响应无效，未能确认结果。");
  }
}

function tiktokClient(deadline: number) {
  const appKey = credential("TIKTOK_APP_KEY"), secret = credential("TIKTOK_APP_SECRET");
  const token = credential("TIKTOK_LOTUS_ACCESS_TOKEN"), cipher = credential("TIKTOK_LOTUS_SHOP_CIPHER");
  if (!appKey || !secret || !token || !cipher) blocked("TikTok Lotus Bloom 只读预检凭证未配置完整。");
  async function request(path: string, method: "GET" | "POST", params: Record<string, string>, body?: unknown) {
    // POST is allowed only for the documented read-only product search endpoint.
    if (!((method === "GET" && ["/authorization/202309/shops", "/product/202312/prerequisites"].includes(path)) ||
      (method === "POST" && path === "/product/202502/products/search"))) blocked("不允许的预检接口。");
    const query: Record<string, string> = { ...params, app_key: appKey, timestamp: String(Math.floor(Date.now() / 1000)) };
    const text = body === undefined ? undefined : JSON.stringify(body);
    const pairs = Object.keys(query).sort().map((key) => `${key}${query[key]}`).join("");
    query.sign = createHmac("sha256", secret).update(`${secret}${path}${pairs}${text ?? ""}${secret}`).digest("hex");
    const url = endpoint(path, "TIKTOK_API_BASE", TIKTOK_ORIGIN);
    Object.entries(query).forEach(([key, value]) => url.searchParams.set(key, value));
    const result = await fetchJson(url, { method, headers: { "content-type": "application/json", "x-tts-access-token": token }, body: text }, deadline);
    if (result.code !== 0 && result.code !== "0") blocked("TikTok 未返回明确的 API 成功状态。");
    return record(result.data);
  }
  return { request, cipher };
}

function result(platform: string, store: string, action: ChannelPreflightResult["action"], message: string, remoteId?: string): ChannelPreflightResult {
  return { platform, store, action, status: action === "create_candidate" ? "passed" : action === "already_exists" ? "info" : "blocked",
    message, checkedAt: new Date().toISOString(), ...(remoteId ? { remoteId } : {}) };
}

async function preflightTikTok(sku: string): Promise<ChannelPreflightResult> {
  const { request, cipher } = tiktokClient(Date.now() + 60_000);
  const identity = await request("/authorization/202309/shops", "GET", {});
  if (!Array.isArray(identity.shops) || !identity.shops.every(object)) blocked("TikTok 店铺身份响应缺失。");
  const shops = identity.shops.filter((shop) => shop.id === LOTUS_STORE_ID && shop.cipher === cipher);
  if (shops.length !== 1) blocked("TikTok 授权店铺与 Lotus Bloom 的指定身份不一致。");
  const prerequisites = await request("/product/202312/prerequisites", "GET", { shop_cipher: cipher });
  const checks = prerequisites.check_results;
  if (!Array.isArray(checks) || !checks.length || !checks.every((check) => object(check) && typeof check.is_failed === "boolean")) {
    blocked("TikTok 店铺前置检查结果缺失或不完整。");
  }
  if (checks.some((check) => check.is_failed)) blocked("TikTok 店铺上架前置条件未通过。");

  let pageToken = "", expectedTotal: number | undefined;
  const seenTokens = new Set<string>(), seenProducts = new Set<string>();
  for (let page = 0; page < MAX_PAGES; page++) {
    const data = await request("/product/202502/products/search", "POST", {
      shop_cipher: cipher, page_size: "100", ...(pageToken ? { page_token: pageToken } : {}),
    }, { seller_skus: [sku], status: "ALL" });
    // The live API can omit products for an explicitly empty, terminal result.
    // Missing/null/malformed collections in every other shape remain blocked.
    const products = data.products === undefined && data.total_count === 0 && data.next_page_token === "" ? [] : data.products;
    if (!Array.isArray(products) || !products.every(object) || !Number.isSafeInteger(data.total_count) || (data.total_count as number) < 0) {
      blocked("TikTok SKU 查重结果或总数缺失，无法确认无重复。");
    }
    if (expectedTotal !== undefined && expectedTotal !== data.total_count) blocked("TikTok 查重分页总数发生变化，请重新预检。");
    expectedTotal = data.total_count as number;
    for (const product of products) {
      // Reject numeric IDs rather than stringify a potentially rounded 19-digit value.
      const id = product.id ?? product.product_id;
      if (typeof id !== "string" || !id || seenProducts.has(id) || !Array.isArray(product.skus) || !product.skus.length ||
        !product.skus.every((item) => object(item) && typeof item.seller_sku === "string")) blocked("TikTok 商品身份或 SKU 结构不完整。");
      seenProducts.add(id);
      if (product.skus.some((item) => item.seller_sku === sku)) {
        return result("TikTok Shop", "Lotus Bloom", "already_exists", `${sku} 已存在，应转为更新/回读，禁止重复创建。`, id);
      }
    }
    const next = data.next_page_token;
    if (next !== undefined && next !== null && typeof next !== "string") blocked("TikTok 分页标识无效。");
    if (!next) {
      if (seenProducts.size !== expectedTotal) blocked("TikTok SKU 查重分页不完整，无法确认无重复。");
      return result("TikTok Shop", "Lotus Bloom", "create_candidate", `${sku} 完整查重未发现重复，店铺前置检查通过；仅可继续准备资料，未执行写入。`);
    }
    if (seenTokens.has(next) || !products.length || seenProducts.size >= expectedTotal) blocked("TikTok 查重分页不完整或循环。");
    seenTokens.add(next);
    pageToken = next;
  }
  return blocked("TikTok 查重超过分页上限，无法确认无重复。");
}

function sheinClient(deadline: number) {
  const openKey = credential("SHEIN_STORE_A_OPEN_KEY_ID"), secret = credential("SHEIN_STORE_A_SECRET_KEY");
  if (!openKey || !secret) blocked("SHEIN yipaneima 只读预检凭证未配置完整。");
  return async function request(path: string, method: "GET" | "POST", body?: unknown) {
    const allowed = method === "GET" ? ["/open-api/goods/product/check-publish-permission"] : [
      "/open-api/openapi-business-backend/query-store-info", "/open-api/goods/product/check-supplierSku-repeated",
    ];
    if (!allowed.includes(path)) blocked("不允许的预检接口。");
    const timestamp = String(Date.now()), randomKey = randomBytes(3).toString("hex").slice(0, 5);
    const digest = createHmac("sha256", `${secret}${randomKey}`).update(`${openKey}&${timestamp}&${path}`).digest("hex");
    const payload = await fetchJson(endpoint(path, "SHEIN_API_BASE_URL", SHEIN_ORIGIN), {
      method, headers: { "content-type": "application/json;charset=UTF-8", "x-lt-openKeyId": openKey,
        "x-lt-timestamp": timestamp, "x-lt-signature": `${randomKey}${Buffer.from(digest, "utf8").toString("base64")}`, language: "zh-cn" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }, deadline);
    if (payload.code !== 0 && payload.code !== "0") blocked("SHEIN 未返回明确的 API 成功状态。");
    // These endpoints use info: identity/permission are objects, SKU checks are arrays.
    // Validate each endpoint below; never recursively select an unrelated field.
    if (payload.info === undefined || payload.data !== undefined) blocked("SHEIN 返回了缺失或歧义数据结构。");
    return payload.info;
  };
}

async function preflightShein(sku: string): Promise<ChannelPreflightResult> {
  const request = sheinClient(Date.now() + 60_000);
  const store = record(await request("/open-api/openapi-business-backend/query-store-info", "POST", {}));
  // Official query-store-info response: info.storeInfo, alongside storeProductQuota.
  const identity = record(store.storeInfo, "SHEIN 店铺身份响应缺失。");
  // This supplier ID is short enough for JSON numbers; remote long product IDs are never converted.
  if (!([YIPANEIMA_STORE_ID, 4640053] as unknown[]).includes(identity.supplierId) || !(["1", 1] as unknown[]).includes(identity.storeStatus)) {
    blocked("SHEIN 店铺身份或营业状态与 yipaneima 配置不一致。");
  }
  const permission = record(await request("/open-api/goods/product/check-publish-permission", "GET"));
  if (permission.canPublishProduct !== true) blocked("SHEIN 没有明确确认商品发布权限。");
  const duplicates = await request("/open-api/goods/product/check-supplierSku-repeated", "POST", { supplierSkuList: [sku] });
  // One requested SKU must receive exactly one explicit matching outcome.
  if (!Array.isArray(duplicates) || duplicates.length !== 1 || !object(duplicates[0]) ||
    duplicates[0].supplierSku !== sku || typeof duplicates[0].repeated !== "boolean") {
    blocked("SHEIN SKU 查重结果缺失或与所选 SKU 不符。");
  }
  if (duplicates[0].repeated) return result("SHEIN", "yipaneima", "already_exists", `${sku} 已存在，应转为更新/回读，禁止重复创建。`);
  return result("SHEIN", "yipaneima", "create_candidate", `${sku} 明确查重无重复且店铺具备发布权限；仅可继续准备资料，未执行写入。`);
}

export async function runChannelPreflights(payload: ListingPayload, connections: ListingConnection[]) {
  const results: ChannelPreflightResult[] = [], issues: ValidationIssue[] = [];
  for (const [platformId, config] of Object.entries(payload.configs || {})) {
    if (!config?.selected) continue;
    const connection = connections.find((item) => item.id === platformId);
    const target = connection?.stores.find((item) => item.id === config.storeId);
    // Other stores are not silently represented as supported or passed.
    if (!((platformId === "tiktok" && config.storeId === LOTUS_STORE_ID) || (platformId === "shein" && config.storeId === YIPANEIMA_STORE_ID))) continue;
    let outcome: ChannelPreflightResult;
    try {
      if (!target?.preflightEnabled) blocked("指定店铺尚未启用只读实时预检。");
      const sku = typeof config.listingSku === "string" ? config.listingSku.trim() : "";
      if (!sku || sku.length > 200 || /[\u0000-\u001f\u007f]/.test(sku)) blocked("请提供有效的平台 SKU 后执行预检。");
      outcome = platformId === "tiktok" ? await preflightTikTok(sku) : await preflightShein(sku);
    } catch (error) {
      const message = error instanceof PreflightError ? error.message : "只读预检失败，未能确认结果。";
      outcome = result(connection?.name || platformId, target?.name || (platformId === "tiktok" ? "Lotus Bloom" : "yipaneima"), "blocked", `${message} 未执行任何写入。`);
    }
    results.push(outcome);
    issues.push({ severity: outcome.status === "blocked" ? "BLOCKING" : "INFO", platform: `${outcome.platform} · ${outcome.store}`, message: outcome.message });
  }
  return { results, issues };
}
