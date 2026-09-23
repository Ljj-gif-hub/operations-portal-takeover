import test, { beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createPublicationAdapter, uploadPublicationImages, PublicationError } from "../lib/listing/publication-adapters.ts";

const LOTUS = "7494550958964049423", SHEIN = "4640053", SKU = "TEST-REVIEWED-1";
const KEY = "5c9c384f-14ca-4e7b-a743-863654d9fed4";
const keys = ["TIKTOK_APP_KEY", "TIKTOK_APP_SECRET", "TIKTOK_LOTUS_ACCESS_TOKEN", "TIKTOK_LOTUS_SHOP_CIPHER", "SHEIN_STORE_A_OPEN_KEY_ID", "SHEIN_STORE_A_SECRET_KEY", "TIKTOK_API_BASE", "SHEIN_API_BASE_URL"];
let saved, fetchBefore, calls, queue;
const tt = (data) => ({ code: 0, data }), sh = (info) => ({ code: "0", info });
const identity = () => tt({ shops: [{ id: LOTUS, cipher: "test-cipher" }] });
const sheinIdentity = () => sh({ storeInfo: { supplierId: 4640053, storeStatus: 1 } });
function tiktokPlan() { return { platform: "tiktok", storeId: LOTUS, listingSku: SKU, officialPayload: {
  save_mode: "LISTING", category_id: "1234", category_version: "v2", title: "Reviewed title", description: "Reviewed description",
  main_images: [{ uri: "tos/test/image" }], package_weight: { value: "2", unit: "KILOGRAM" }, package_dimensions: { length: "5", width: "6", height: "7", unit: "CENTIMETER" },
  skus: [{ seller_sku: SKU, price: { amount: "23.19", currency: "USD" }, inventory: [{ warehouse_id: "9999999999999999999", quantity: 3 }] }],
} }; }
function sheinPlan() { return { platform: "shein", storeId: SHEIN, listingSku: SKU, officialPayload: {
  category_id: 1234, product_type_id: 5678, multi_language_name_list: [{ language: "en", name: "Reviewed title" }],
  skc_list: [{ supplier_code: SKU, image_info: { image_info_list: [{ image_url: "https://img.shein.example/approved.jpg", image_type: 1, image_sort: 1 }] },
    sku_list: [{ supplier_sku: SKU, length: "4", width: "5", height: "6", weight: 80, stock_info_list: [{ inventory_num: 8, supplier_warehouse_id: "PS-REVIEWED" }], cost_info: { cost_price: "12.30", currency: "USD" } }] }],
} }; }
function preflight(platform = "tiktok") {
  if (platform === "tiktok") queue.push(identity(), tt({ check_results: [{ is_failed: false }] }), tt({ products: [], total_count: 0, next_page_token: "" }));
  else queue.push(sheinIdentity(), sh({ canPublishProduct: true }), sh([{ repeated: false, supplierSku: SKU }]));
}
beforeEach(() => {
  saved = new Map(keys.flatMap((key) => [key, `${key}_FILE`]).map((key) => [key, process.env[key]]));
  for (const key of saved.keys()) delete process.env[key];
  Object.assign(process.env, { TIKTOK_APP_KEY: "test-key", TIKTOK_APP_SECRET: "test-secret", TIKTOK_LOTUS_ACCESS_TOKEN: "test-token", TIKTOK_LOTUS_SHOP_CIPHER: "test-cipher", SHEIN_STORE_A_OPEN_KEY_ID: "test-open", SHEIN_STORE_A_SECRET_KEY: "test-shein-secret" });
  fetchBefore = globalThis.fetch; calls = []; queue = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: new URL(url), options }); assert.equal(options.redirect, "error"); assert.ok(options.signal instanceof AbortSignal);
    assert.ok(queue.length, "Unexpected API call"); const response = queue.shift();
    if (response instanceof Error) throw response;
    if (response.http) return { ok: false, status: response.http };
    if (response.malformed) return { ok: true, status: 200, json: async () => { throw new Error("private response"); } };
    return { ok: true, status: 200, json: async () => structuredClone(response) };
  };
});
afterEach(() => { globalThis.fetch = fetchBefore; for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } });
const createCalls = () => calls.filter((call) => ["/product/202309/products", "/open-api/goods/product/publishOrEdit"].includes(call.url.pathname));

test("TikTok uses reviewed values, stable idempotency and PASS before exactly one create", async () => {
  const plan = tiktokPlan(), adapter = createPublicationAdapter(plan); plan.officialPayload.skus[0].price.amount = "999.00";
  preflight(); queue.push(tt({ check_result: "PASS" }), tt({ product_id: "1732605761721045519" }));
  const receipt = await adapter.create({ idempotencyKey: KEY });
  assert.equal(receipt.status, "submitted"); assert.equal(receipt.auditApproved, false); assert.equal(receipt.createAttempts, 1);
  const body = JSON.parse(createCalls()[0].options.body);
  assert.equal(body.skus[0].price.amount, "23.19"); assert.equal(body.category_id, "1234"); assert.equal(body.idempotency_key, KEY);
  assert.equal(calls.at(-2).url.pathname, "/product/202309/products/listing_check");
  assert.ok(!JSON.parse(calls.at(-2).options.body).idempotency_key);
  await assert.rejects(adapter.create({ idempotencyKey: KEY }), PublicationError); assert.equal(createCalls().length, 1);
});
for (const result of [undefined, "FAIL", "pass"]) test(`TikTok never creates without explicit PASS: ${result}`, async () => {
  preflight(); queue.push(tt({ check_result: result })); await assert.rejects(createPublicationAdapter(tiktokPlan()).create({ idempotencyKey: KEY })); assert.equal(createCalls().length, 0);
});
test("duplicate found prevents official listing check and create", async () => {
  queue.push(identity(), tt({ check_results: [{ is_failed: false }] }), tt({ products: [{ id: "123", skus: [{ seller_sku: SKU }] }], total_count: 1 }));
  await assert.rejects(createPublicationAdapter(tiktokPlan()).create({ idempotencyKey: KEY })); assert.equal(createCalls().length, 0); assert.equal(calls.length, 3);
});
for (const response of [new Error("test-token test-secret request failed"), { http: 503 }, { http: 409 }, { http: 408 }, { malformed: true }, tt({})]) test(`uncertain creates are never retried: ${response.http ?? response.message ?? "malformed"}`, async () => {
  const adapter = createPublicationAdapter(tiktokPlan()); preflight(); queue.push(tt({ check_result: "PASS" }), response);
  await assert.rejects(adapter.create({ idempotencyKey: KEY }), (error) => { assert.equal(error.code, "outcome_unknown"); assert.equal(error.writeAttempted, true); assert.doesNotMatch(error.message, /test-token|test-secret/); return true; });
  await assert.rejects(adapter.create({ idempotencyKey: KEY })); assert.equal(createCalls().length, 1);
});
test("SHEIN uses reviewed payload and returns submission not approval", async () => {
  const plan = sheinPlan(); preflight("shein"); queue.push(sh({ success: true, spu_name: "g12345678" }));
  const receipt = await createPublicationAdapter(plan).create(); assert.equal(receipt.remoteId, "g12345678"); assert.equal(receipt.auditApproved, false);
  assert.deepEqual(JSON.parse(createCalls()[0].options.body), plan.officialPayload); assert.equal(createCalls().length, 1);
});
test("SHEIN existing SKU cannot be overwritten", async () => {
  queue.push(sheinIdentity(), sh({ canPublishProduct: true }), sh([{ repeated: true, supplierSku: SKU }]));
  await assert.rejects(createPublicationAdapter(sheinPlan()).create()); assert.equal(createCalls().length, 0);
});
test("plans reject wrong store, wrong SKU, multi SKU and edit IDs before network", () => {
  for (const change of [(p) => p.storeId = "wrong", (p) => p.officialPayload.skus[0].seller_sku = "wrong", (p) => p.officialPayload.skus.push(p.officialPayload.skus[0]), (p) => p.officialPayload.product_id = "123"]) {
    const plan = tiktokPlan(); change(plan); assert.throws(() => createPublicationAdapter(plan));
  }
  const plan = sheinPlan(); plan.officialPayload.spu_name = "gexisting"; assert.throws(() => createPublicationAdapter(plan)); assert.equal(calls.length, 0);
});
test("missing idempotency blocks before any remote request", async () => { await assert.rejects(createPublicationAdapter(tiktokPlan()).create()); assert.equal(calls.length, 0); });
test("malicious official API override is blocked before transmission", async () => {
  process.env.TIKTOK_API_BASE = "https://attacker.invalid";
  await assert.rejects(createPublicationAdapter(tiktokPlan()).create({ idempotencyKey: KEY })); assert.equal(calls.length, 0);
});
test("TikTok readBack checks exact shop, long ID and SKU without claiming audit approval", async () => {
  queue.push(identity(), tt({ id: "1732605761721045519", shop_id: LOTUS, skus: [{ seller_sku: SKU }], status: "PENDING" }));
  const receipt = await createPublicationAdapter(tiktokPlan()).readBack("1732605761721045519");
  assert.equal(receipt.status, "verified"); assert.equal(receipt.skuVerified, true); assert.equal(receipt.auditApproved, false); assert.equal(receipt.platformStatus, "PENDING"); assert.equal(createCalls().length, 0);
});
for (const mismatch of [{ id: "123" }, { id: "123", product_id: "1732605761721045519" }, { shop_id: "wrong" }, { skus: [{ seller_sku: "wrong" }] }, { id: 1732605761721045519 }]) test(`TikTok readBack rejects mismatch ${JSON.stringify(mismatch)}`, async () => {
  queue.push(identity(), tt({ id: "1732605761721045519", shop_id: LOTUS, skus: [{ seller_sku: SKU }], ...mismatch }));
  await assert.rejects(createPublicationAdapter(tiktokPlan()).readBack("1732605761721045519"));
});
test("SHEIN empty propagation result is pending, not verified", async () => {
  queue.push(sheinIdentity(), sh({ meta: { count: 0 }, data: [] }));
  const receipt = await createPublicationAdapter(sheinPlan()).readBack("g12345678"); assert.equal(receipt.status, "pending"); assert.equal(receipt.skuVerified, false); assert.equal(receipt.auditApproved, false);
});
test("SHEIN exact explicit readback identity and SKU, unknown schema fails closed", async () => {
  // Same structural fields as the 2026-09-11 read-only nonempty searchProduct response.
  const record = { spuName: "h250312524496", spuShelfStatus: 1, categoryId: "1234", skcList: [{ skcName: "shfixture", supplierCode: SKU, skcShelfStatus: 1,
    skuList: [{ skuCode: "fixtureremote", supplierSku: SKU, skuSalesAttributeList: [], priceList: [], costList: [], inventoryList: [] }] }] };
  queue.push(sheinIdentity(), sh({ meta: { count: 1 }, data: [record] }));
  const readback = await createPublicationAdapter(sheinPlan()).readBack("h250312524496");
  assert.equal(readback.status, "verified"); assert.equal(readback.platformStatus, "1"); assert.equal(readback.auditApproved, false);
  queue.push(sheinIdentity(), sh({ meta: { count: 1 }, data: [{ arbitraryNested: record }] }));
  await assert.rejects(createPublicationAdapter(sheinPlan()).readBack("h250312524496"));
});
for (const platform of ["tiktok", "shein"]) test(`${platform} image upload uses multipart and returned identifier, no creates`, async () => {
  const plan = platform === "tiktok" ? tiktokPlan() : sheinPlan(); queue.push(platform === "tiktok" ? identity() : sheinIdentity());
  queue.push(platform === "tiktok" ? tt({ uri: "tos/new/image" }) : sh({ image_url: "https://img.shein.example/new.jpg" }));
  const images = await createPublicationAdapter(plan).uploadImages([{ name: "photo.jpg", type: "image/jpeg", bytes: new Uint8Array([1, 2, 3]), imageType: 5 }]);
  assert.equal(images.length, 1); assert.equal(images[0].sha256.length, 64); assert.ok(calls.at(-1).options.body instanceof FormData);
  assert.equal(calls.at(-1).options.headers["content-type"], undefined); assert.equal(createCalls().length, 0);
  if (platform === "shein") assert.equal(calls.at(-1).options.body.get("image_type"), "5");
});
test("all image metadata checked before first upload", async () => {
  await assert.rejects(createPublicationAdapter(tiktokPlan()).uploadImages([{ name: "bad\nname.jpg", type: "image/jpeg", bytes: new Uint8Array([1]) }])); assert.equal(calls.length, 0);
});
test("concurrent calls on one adapter still issue only one create", async () => {
  globalThis.fetch = async (url, options) => {
    const path = new URL(url).pathname; calls.push({ url: new URL(url), options });
    const response = path.endsWith("/shops") ? identity() : path.endsWith("/prerequisites") ? tt({ check_results: [{ is_failed: false }] }) :
      path.endsWith("/search") ? tt({ products: [], total_count: 0, next_page_token: "" }) : path.endsWith("/listing_check") ? tt({ check_result: "PASS" }) : tt({ product_id: "123456789" });
    return { ok: true, status: 200, json: async () => response };
  };
  const adapter = createPublicationAdapter(tiktokPlan());
  const outcomes = await Promise.allSettled([adapter.create({ idempotencyKey: KEY }), adapter.create({ idempotencyKey: KEY })]);
  assert.equal(outcomes.filter((result) => result.status === "fulfilled").length, 1); assert.equal(createCalls().length, 1);
});
test("SHEIN create connection loss is uncertain and consumes its only attempt", async () => {
  const adapter = createPublicationAdapter(sheinPlan()); preflight("shein"); queue.push(new Error("test-shein-secret"));
  await assert.rejects(adapter.create(), (error) => error.code === "outcome_unknown" && error.writeAttempted);
  await assert.rejects(adapter.create()); assert.equal(createCalls().length, 1);
});
test("4xx create rejection is explicit but still never automatically retried", async () => {
  const adapter = createPublicationAdapter(tiktokPlan()); preflight(); queue.push(tt({ check_result: "PASS" }), { http: 400 });
  await assert.rejects(adapter.create({ idempotencyKey: KEY }), (error) => error.code === "rejected" && error.writeAttempted);
  await assert.rejects(adapter.create({ idempotencyKey: KEY })); assert.equal(createCalls().length, 1);
});
test("standalone uploader needs only exact store identity, no SKU or official payload", async () => {
  queue.push(sheinIdentity(), sh({ image_url: "https://img.shein.example/preparation.jpg" }));
  const uploaded = await uploadPublicationImages({ platform: "shein", storeId: SHEIN }, [{ name: "preparation.jpg", type: "image/jpeg", imageType: 2, bytes: new Uint8Array([1, 2, 3]) }]);
  assert.equal(uploaded[0].imageType, 2); assert.equal(uploaded[0].url, "https://img.shein.example/preparation.jpg"); assert.equal(createCalls().length, 0);
});
test("standalone uploader validates target and immutable bytes before remote upload", async () => {
  await assert.rejects(uploadPublicationImages({ platform: "shein", storeId: "wrong" }, [{ name: "p.jpg", type: "image/jpeg", bytes: new Uint8Array([1]) }]));
  assert.equal(calls.length, 0);
  queue.push(identity(), tt({ uri: "tos/preparation/image" }));
  const bytes = new Uint8Array([1, 2, 3]); const promise = uploadPublicationImages({ platform: "tiktok", storeId: LOTUS }, [{ name: "p.jpg", type: "image/jpeg", bytes }]);
  bytes.fill(9); const uploaded = await promise;
  assert.equal(uploaded[0].sha256, "039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81");
});
