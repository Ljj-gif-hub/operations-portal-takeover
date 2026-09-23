// Server-only. The caller owns durable locks, reviewed-plan hashes and receipts.
// These adapters never refresh tokens, retry writes, choose business values or approve products.
import { createHash, createHmac, randomBytes } from "node:crypto";
import { credential } from "./credentials.ts";
import { runChannelPreflights } from "./platform-preflight.ts";
import type { ListingConnection, ListingPayload } from "./types";

type ObjectValue = Record<string, unknown>;
export type PublicationPlan = { platform: "tiktok" | "shein"; storeId: string; listingSku: string; officialPayload: ObjectValue };
export type PublicationTarget = Pick<PublicationPlan, "platform" | "storeId">;
export type PublicationImage = { name: string; type: string; bytes: Uint8Array; imageType?: 1 | 2 | 5 | 6 };
export type SubmissionReceipt = { status: "submitted"; platform: string; storeId: string; listingSku: string; remoteId: string;
  writeAttempted: true; createAttempts: 1; auditApproved: false; submittedAt: string };
export type ReadBackReceipt = { status: "verified" | "pending"; platform: string; storeId: string; listingSku: string; remoteId: string;
  identityVerified: true; skuVerified: boolean; auditApproved: false; platformStatus?: string; checkedAt: string };
export class PublicationError extends Error {
  code: "blocked" | "rejected" | "outcome_unknown";
  writeAttempted: boolean;
  constructor(code: PublicationError["code"], message: string, writeAttempted = false) {
    super(message); this.name = "PublicationError"; this.code = code; this.writeAttempted = writeAttempted;
  }
}
const LOTUS = "7494550958964049423", YIPANEIMA = "4640053";
const TIKTOK = "https://open-api.tiktokglobalshop.com", SHEIN = "https://openapi.sheincorp.cn";
function fail(message: string): never { throw new PublicationError("blocked", message); }
function isObject(value: unknown): value is ObjectValue { return !!value && typeof value === "object" && !Array.isArray(value); }
function object(value: unknown, message = "平台返回结构不完整，未能确认结果。"): ObjectValue {
  if (!isObject(value)) fail(message); return value;
}
function list(value: unknown, message = "已审核资料结构不完整。"): ObjectValue[] {
  if (!Array.isArray(value) || !value.length || !value.every(isObject)) fail(message); return value;
}
function nonempty(value: unknown): value is string { return typeof value === "string" && !!value.trim(); }
function id(value: unknown, platform: PublicationPlan["platform"]): value is string {
  return typeof value === "string" && (platform === "tiktok" ? /^\d{1,30}$/ : /^[a-zA-Z][a-zA-Z0-9]{1,100}$/).test(value);
}
function scalarStatus(value: unknown): string | undefined {
  const known = ["ACTIVE", "PENDING", "AUDITING", "DRAFT", "FAILED", "DELETED", "SELLER_DEACTIVATED", "PLATFORM_DEACTIVATED", "FROZEN", "APPROVED", "REJECTED", "IN_REVIEW", "LIVE", "INACTIVE"];
  return typeof value === "string" && known.includes(value) ? value : undefined;
}
function origin(platform: PublicationPlan["platform"]): string {
  const expected = platform === "tiktok" ? TIKTOK : SHEIN;
  const configured = process.env[platform === "tiktok" ? "TIKTOK_API_BASE" : "SHEIN_API_BASE_URL"]?.trim();
  if (configured) {
    let parsed: URL; try { parsed = new URL(configured); } catch { return fail("官方 API 地址配置无效。"); }
    if (parsed.origin !== expected || parsed.pathname !== "/" || parsed.search || parsed.hash || parsed.username || parsed.password) fail("仅允许固定官方 HTTPS API 地址。");
  }
  return expected;
}
function requireCredential(name: string): string { const value = credential(name); if (!value) fail("发布凭据未配置完整。"); return value; }

async function transport(url: URL, init: RequestInit, write: boolean): Promise<ObjectValue> {
  let response: Response;
  try { response = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(60_000) }); }
  catch { throw new PublicationError(write ? "outcome_unknown" : "blocked", write ? "平台写入结果未知；必须先回读核对，禁止自动重试。" : "平台连接失败，未能确认结果。", write); }
  if (!response.ok) {
    const uncertain = write && (response.status === 408 || response.status === 409 || response.status >= 500);
    throw new PublicationError(uncertain ? "outcome_unknown" : "rejected", uncertain ? "平台写入结果未知；必须先回读核对，禁止自动重试。" : "平台拒绝请求；未重试。", write);
  }
  let payload: unknown; try { payload = await response.json(); } catch { payload = undefined; }
  if (!isObject(payload)) throw new PublicationError(write ? "outcome_unknown" : "blocked", "平台返回结构不完整，未能确认结果。", write);
  if (payload.code !== 0 && payload.code !== "0") {
    throw new PublicationError(payload.code === undefined && write ? "outcome_unknown" : "rejected", "平台未返回明确成功状态；未重试。", write);
  }
  return payload;
}

function api(platform: PublicationPlan["platform"]) {
  return async (path: string, method: "GET" | "POST", body?: ObjectValue | FormData, write = false): Promise<ObjectValue> => {
    const root = origin(platform);
    // All paths originate in this module, and user payloads never select a destination.
    if (!path.startsWith("/") || path.includes("?") || path.includes("..")) fail("非法平台 API 路径。");
    const url = new URL(path, root), headers: Record<string, string> = {};
    const multipart = body instanceof FormData;
    const text = body === undefined || multipart ? undefined : JSON.stringify(body);
    if (!multipart) headers["content-type"] = "application/json;charset=UTF-8";
    if (platform === "tiktok") {
      const key = requireCredential("TIKTOK_APP_KEY"), secret = requireCredential("TIKTOK_APP_SECRET");
      const token = requireCredential("TIKTOK_LOTUS_ACCESS_TOKEN"), cipher = requireCredential("TIKTOK_LOTUS_SHOP_CIPHER");
      const query: Record<string, string> = { app_key: key, timestamp: String(Math.floor(Date.now() / 1000)) };
      if (path !== "/authorization/202309/shops" && path !== "/product/202309/images/upload") query.shop_cipher = cipher;
      const pairs = Object.keys(query).sort().map((name) => `${name}${query[name]}`).join("");
      query.sign = createHmac("sha256", secret).update(`${secret}${path}${pairs}${text ?? ""}${secret}`).digest("hex");
      Object.entries(query).forEach(([name, value]) => url.searchParams.set(name, value));
      headers["x-tts-access-token"] = token;
    } else {
      const key = requireCredential("SHEIN_STORE_A_OPEN_KEY_ID"), secret = requireCredential("SHEIN_STORE_A_SECRET_KEY");
      const timestamp = String(Date.now()), nonce = randomBytes(3).toString("hex").slice(0, 5);
      const digest = createHmac("sha256", `${secret}${nonce}`).update(`${key}&${timestamp}&${path}`).digest("hex");
      Object.assign(headers, { "x-lt-openKeyId": key, "x-lt-timestamp": timestamp, "x-lt-signature": `${nonce}${Buffer.from(digest).toString("base64")}`, language: "zh-cn" });
    }
    const response = await transport(url, { method, headers, body: multipart ? body : text }, write);
    if (platform === "shein" && (response.info === undefined || response.data !== undefined)) throw new PublicationError(write ? "outcome_unknown" : "blocked", "SHEIN 响应缺失或存在歧义，需回读核对。", write);
    const data = platform === "tiktok" ? response.data : response.info;
    if (!isObject(data)) throw new PublicationError(write ? "outcome_unknown" : "blocked", "平台成功响应缺少结果，需回读核对。", write);
    return data;
  };
}

function validateTarget(plan: PublicationTarget) {
  if (!isObject(plan) || !((plan.platform === "tiktok" && plan.storeId === LOTUS) || (plan.platform === "shein" && plan.storeId === YIPANEIMA))) fail("该平台或店铺未启用发布适配器。");
}

async function verifyIdentity(plan: PublicationTarget) {
  validateTarget(plan);
  const request = api(plan.platform);
  if (plan.platform === "tiktok") {
    const data = await request("/authorization/202309/shops", "GET");
    const matching = list(data.shops).filter((row) => row.id === plan.storeId && row.cipher === requireCredential("TIKTOK_LOTUS_SHOP_CIPHER"));
    if (matching.length !== 1) fail("授权店铺与已审核目标不一致。");
  } else {
    const data = await request("/open-api/openapi-business-backend/query-store-info", "POST", {});
    const store = object(data.storeInfo);
    if (![plan.storeId, 4640053].includes(store.supplierId as string) || ![1, "1"].includes(store.storeStatus as number)) fail("授权店铺与已审核目标不一致或店铺未营业。");
  }
}

// Preparation-stage uploader: requires an exact target, not a fabricated product payload.
// Call one image at a time when the caller needs to persist each successful upload receipt.
export async function uploadPublicationImages(target: PublicationTarget, files: PublicationImage[]) {
  validateTarget(target);
  const plan = { platform: target.platform, storeId: target.storeId };
  if (!Array.isArray(files) || files.length < 1 || files.length > 20) fail("图片数量无效。");
  for (const file of files) {
    const max = (plan.platform === "tiktok" ? 10 : 3) * 1024 * 1024;
    if (!file || !nonempty(file.name) || /[\r\n/\\]/.test(file.name) || !["image/jpeg", "image/png", "image/webp"].includes(file.type) || !(file.bytes instanceof Uint8Array) || !file.bytes.length || file.bytes.length > max) fail("图片格式、文件名或大小不符合要求。");
    if (plan.platform === "shein" && ![1, 2, 5, 6].includes(file.imageType ?? 1)) fail("SHEIN 图片类型无效。");
  }
  // Snapshot bytes before awaiting identity so callers cannot mutate validated image data.
  const images = files.map((file) => ({ ...file, bytes: Uint8Array.from(file.bytes) }));
  await verifyIdentity(plan);
  const request = api(plan.platform);
  const uploaded: Array<{ name: string; sha256: string; uri?: string; url?: string; imageType?: number }> = [];
  for (const file of images) {
    const form = new FormData(), imageType = file.imageType ?? 1;
    form.set(plan.platform === "tiktok" ? "use_case" : "image_type", plan.platform === "tiktok" ? "MAIN_IMAGE" : String(imageType));
    form.set(plan.platform === "tiktok" ? "data" : "file", new Blob([Uint8Array.from(file.bytes).buffer], { type: file.type }), file.name);
    const data = await request(plan.platform === "tiktok" ? "/product/202309/images/upload" : "/open-api/goods/upload-pic", "POST", form, true);
    const remote = plan.platform === "tiktok" ? data.uri : data.image_url;
    if (!nonempty(remote) || (plan.platform === "tiktok" ? remote.includes("://") : !/^https:\/\//.test(remote))) throw new PublicationError("outcome_unknown", "图片上传结果缺少有效标识；未重试。", true);
    uploaded.push({ name: file.name, sha256: createHash("sha256").update(file.bytes).digest("hex"), ...(plan.platform === "tiktok" ? { uri: remote } : { url: remote, imageType }) });
  }
  return uploaded;
}

function validatePlan(plan: PublicationPlan): ObjectValue {
  validateTarget(plan);
  if (!nonempty(plan.listingSku) || plan.listingSku !== plan.listingSku.trim() || plan.listingSku.length > 200 || /[\x00-\x1f\x7f]/.test(plan.listingSku)) fail("已审核 SKU 无效。");
  let payload: ObjectValue;
  try { payload = structuredClone(object(plan.officialPayload)); } catch { return fail("已审核官方资料无效。"); }
  if (plan.platform === "tiktok") {
    const skus = list(payload.skus);
    if (skus.length !== 1 || skus[0].seller_sku !== plan.listingSku || payload.product_id || payload.id || payload.save_mode !== "LISTING") fail("仅允许指定 SKU 的新品 LISTING 计划。");
    if (!nonempty(payload.title) || !nonempty(payload.category_id) || !nonempty(payload.description) || !isObject(payload.package_weight) || !isObject(payload.package_dimensions)) fail("商品标题、类目、描述和包装资料不完整。");
    if (!list(payload.main_images).every((image) => nonempty(image.uri) && !image.uri.includes("://"))) fail("图片必须使用已上传的 TikTok URI。");
    if (!isObject(skus[0].price) || !list(skus[0].inventory).every((row) => nonempty(row.warehouse_id) && Number.isSafeInteger(row.quantity) && (row.quantity as number) >= 0)) fail("价格或发货仓库存资料不完整。");
  } else {
    const skcs = list(payload.skc_list), skus = skcs.flatMap((skc) => list(skc.sku_list));
    if (skcs.length !== 1 || skus.length !== 1 || skus[0].supplier_sku !== plan.listingSku || payload.spu_name || skcs.some((skc) => skc.skc_name) || skus.some((sku) => sku.sku_code)) fail("仅允许指定 SKU 的 SHEIN 新品计划，不允许覆盖已有商品。");
    if (!(typeof payload.category_id === "number" || nonempty(payload.category_id)) || !payload.product_type_id || !list(payload.multi_language_name_list).some((row) => row.language === "en" && nonempty(row.name))) fail("SHEIN 类目、商品类型和英文标题不完整。");
    const images = list(object(skcs[0].image_info).image_info_list);
    if (!images.every((image) => nonempty(image.image_url) && /^https:\/\//.test(image.image_url))) fail("SHEIN 图片必须使用已上传的 HTTPS 图片 URL。");
    if (!["length", "width", "height", "weight"].every((key) => Number(skus[0][key]) > 0) || !list(skus[0].stock_info_list).every((row) => Number.isSafeInteger(row.inventory_num) && (row.inventory_num as number) >= 0)) fail("SHEIN 包装或库存资料不完整。");
  }
  return payload;
}

export function createPublicationAdapter(input: PublicationPlan) {
  const payload = validatePlan(input);
  // Capture scalar identity and clone the payload so callers cannot mutate a checked plan.
  const plan: PublicationPlan = { platform: input.platform, storeId: input.storeId, listingSku: input.listingSku, officialPayload: payload };
  const request = api(plan.platform);
  let createAttempted = false;
  return {
    async create(options: { idempotencyKey?: string } = {}): Promise<SubmissionReceipt> {
      if (createAttempted) fail("该适配器已执行过创建请求；请先回读核对，不可重复创建。");
      const body = structuredClone(payload);
      if (plan.platform === "tiktok") {
        const key = options.idempotencyKey;
        if (!key || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(key)) fail("TikTok 创建需要已持久保存的 UUID v4 幂等键。");
        if (body.idempotency_key !== undefined && body.idempotency_key !== key) fail("已审核计划与持久幂等键不一致。");
        body.idempotency_key = key;
      }
      const configs = { [plan.platform]: { selected: true, storeId: plan.storeId, listingSku: plan.listingSku } };
      const connections = [{ id: plan.platform, name: plan.platform, stores: [{ id: plan.storeId, name: plan.storeId, preflightEnabled: true }] }];
      const checked = await runChannelPreflights({ configs } as ListingPayload, connections as ListingConnection[]);
      if (checked.results.length !== 1 || checked.results[0].action !== "create_candidate") fail("最新店铺预检或 SKU 查重未通过；未提交创建。");
      if (plan.platform === "tiktok") {
        const checkBody = Object.fromEntries(Object.entries(body).filter(([key]) => !["save_mode", "idempotency_key", "category_version"].includes(key)));
        const checked = await request("/product/202309/products/listing_check", "POST", checkBody);
        if (checked.check_result !== "PASS") fail("TikTok 官方商品校验未通过；未提交创建。");
      }
      // No catch retries: the caller must persist the intent before invoking this method.
      // Recheck after the awaits as well: concurrent calls on one instance cannot both write.
      if (createAttempted) fail("该适配器已执行过创建请求；不可并发重复创建。");
      createAttempted = true;
      const created = await request(plan.platform === "tiktok" ? "/product/202309/products" : "/open-api/goods/product/publishOrEdit", "POST", body, true);
      const remoteId = plan.platform === "tiktok" ? created.product_id : created.spu_name;
      if (!id(remoteId, plan.platform) || (plan.platform === "shein" && created.success !== true)) throw new PublicationError("outcome_unknown", "创建响应缺少可靠商品标识，必须回读核对；不可重试创建。", true);
      return { status: "submitted", platform: plan.platform, storeId: plan.storeId, listingSku: plan.listingSku, remoteId,
        writeAttempted: true, createAttempts: 1, auditApproved: false, submittedAt: new Date().toISOString() };
    },
    async readBack(remoteId: string): Promise<ReadBackReceipt> {
      if (!id(remoteId, plan.platform)) fail("回读商品标识无效。");
      await verifyIdentity(plan);
      const receipt: ReadBackReceipt = { status: "pending", platform: plan.platform, storeId: plan.storeId, listingSku: plan.listingSku,
        remoteId, identityVerified: true, skuVerified: false, auditApproved: false, checkedAt: new Date().toISOString() };
      if (plan.platform === "tiktok") {
        const data = await request(`/product/202309/products/${remoteId}`, "GET");
        if ((data.id === undefined && data.product_id === undefined) || (data.id !== undefined && data.id !== remoteId) || (data.product_id !== undefined && data.product_id !== remoteId)) fail("商品回读标识不匹配。");
        if (data.shop_id !== undefined && data.shop_id !== plan.storeId) fail("商品回读店铺不匹配。");
        if (!list(data.skus).some((sku) => sku.seller_sku === plan.listingSku)) fail("商品回读 SKU 不匹配。");
        return { ...receipt, status: "verified", skuVerified: true, platformStatus: scalarStatus(data.status ?? data.product_status) };
      }
      const data = await request("/open-api/goods/searchProduct", "POST", { pageNum: 1, pageSize: 10, supplierSkuList: [plan.listingSku], languageList: ["en"] });
      if (!Array.isArray(data.data) || !data.data.every(isObject) || !isObject(data.meta) || !Number.isSafeInteger(data.meta.count)) fail("SHEIN 商品回读结构不完整，尚未确认结果。");
      if (data.meta.count === 0 && data.data.length === 0) return receipt;
      if (data.data.length !== data.meta.count) fail("SHEIN 商品回读结果不完整，尚未确认结果。");
      // Nonempty searchProduct schema verified read-only on 2026-09-11 for existing ZZ0064.
      // Creation returns snake_case spu_name, while searchProduct uses camelCase spuName.
      const matching = data.data.filter((row) => row.spuName === remoteId);
      if (matching.length !== 1) fail("SHEIN 商品回读标识不匹配。");
      const row = matching[0];
      if (row.supplierId !== undefined && ![plan.storeId, 4640053].includes(row.supplierId as string)) fail("SHEIN 商品回读店铺不匹配。");
      const skus = list(row.skcList).flatMap((skc) => list(skc.skuList));
      if (!skus.some((sku) => sku.supplierSku === plan.listingSku)) fail("SHEIN 商品回读 SKU 不匹配。");
      return { ...receipt, status: "verified", skuVerified: true,
        platformStatus: Number.isSafeInteger(row.spuShelfStatus) && (row.spuShelfStatus as number) >= 0 && (row.spuShelfStatus as number) <= 99 ? String(row.spuShelfStatus) : undefined };
    },
    async uploadImages(files: PublicationImage[]) {
      return uploadPublicationImages(plan, files);
    },
  };
}
