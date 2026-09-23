import assert from "node:assert/strict";
import test, { beforeEach, afterEach } from "node:test";
import { registerHooks } from "node:module";
import { readFileSync, existsSync, mkdtempSync, mkdirSync, writeFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import ts from "typescript";

const project = new URL("../", import.meta.url);
// Exercise the actual route and all its implementation dependencies, not test doubles.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) specifier = new URL(specifier.slice(2), project).href;
    if (specifier.startsWith("file:") || specifier.startsWith(".")) {
      const resolved = new URL(specifier, context.parentURL || project);
      if (!/\.[a-z0-9]+$/i.test(resolved.pathname) && existsSync(`${fileURLToPath(resolved)}.ts`)) specifier = `${resolved.href}.ts`;
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith(project.href) && url.endsWith(".ts")) {
      return { format: "module", shortCircuit: true, source: ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
      }).outputText };
    }
    return nextLoad(url, context);
  },
});
const { POST } = await import("../app/api/listing/publish/route.ts");

const LOTUS = "7494550958964049423", SHEIN = "4640053", SKU = "OFFLINE-APPROVED-1";
const PRODUCT_ID = "1732605761721045519", SPU = "g12345678";
const image = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=", "base64");
const imageHash = createHash("sha256").update(image).digest("hex");
const form = { title: "Offline reviewed title", description: "Offline reviewed description", packageLengthCm: 5, packageWidthCm: 6, packageHeightCm: 7, packageWeightG: 2000, price: "23.19", currency: "USD", inventory: "3" };
const baseEnv = {
  TIKTOK_APP_KEY: "offline-key", TIKTOK_APP_SECRET: "offline-secret", TIKTOK_LOTUS_ACCESS_TOKEN: "offline-token", TIKTOK_LOTUS_SHOP_CIPHER: "offline-cipher",
  SHEIN_STORE_A_OPEN_KEY_ID: "offline-open", SHEIN_STORE_A_SECRET_KEY: "offline-shein-secret",
};
const managedKeys = [...Object.keys(baseEnv).flatMap((key) => [key, `${key}_FILE`]), "OPS_LISTING_MODE", "OPS_LISTING_TEMPLATES_DIR", "OPS_LISTING_APPROVALS_DIR", "OPS_LISTING_STATE_DIR", "OPS_LISTING_ALLOWED_ORIGINS", "TIKTOK_API_BASE", "SHEIN_API_BASE_URL"];
let previousEnv, previousFetch, directory, approvals, state, calls, mode;
const tt = (data) => ({ code: 0, data });
const sh = (info) => ({ code: "0", info });
const store = (platform) => platform === "tiktok" ? LOTUS : SHEIN;
const mutations = () => calls.filter(({ url }) => ["/product/202309/products", "/product/202309/images/upload", "/open-api/goods/product/publishOrEdit", "/open-api/goods/upload-pic"].includes(url.pathname));
function receipt() {
  const files = readdirSync(state).filter((name) => name.endsWith(".json"));
  assert.equal(files.length, 1);
  return JSON.parse(readFileSync(join(state, files[0]), "utf8"));
}
function plan(platform = "tiktok") {
  return {
    schemaVersion: 1, platform, storeId: store(platform), companySku: "COMPANY-OFFLINE-1", listingSku: SKU,
    approval: { status: "approved", reviewedBy: "offline-reviewer", reviewedAt: new Date(Date.now() - 60000).toISOString(), expiresAt: new Date(Date.now() + 3600000).toISOString() },
    formBindings: { ...form }, assetSha256: [imageHash],
    officialPayload: platform === "tiktok" ? {
      save_mode: "LISTING", category_id: "1234", title: form.title, description: form.description,
      main_images: [{ uri: "tos/offline/previously-reviewed-image" }],
      package_weight: { value: "2", unit: "KILOGRAM" }, package_dimensions: { length: "5", width: "6", height: "7", unit: "CENTIMETER" },
      skus: [{ seller_sku: SKU, price: { amount: form.price, currency: form.currency }, inventory: [{ warehouse_id: "9999999999999999999", quantity: 3 }] }],
    } : {
      category_id: 1234, product_type_id: 5678, multi_language_name_list: [{ language: "en", name: form.title }],
      multi_language_desc_list: [{ language: "en", name: form.description }],
      skc_list: [{ supplier_code: SKU, image_info: { image_info_list: [{ image_url: "https://img.shein.example/offline-approved.jpg", image_type: 1, image_sort: 1 }] },
        sku_list: [{ supplier_sku: SKU, length: "5", width: "6", height: "7", weight: 2000, stock_info_list: [{ inventory_num: 3, supplier_warehouse_id: "PS-OFFLINE" }], cost_info: { cost_price: form.price, currency: form.currency } }] }],
    },
  };
}
function approve(value = plan()) {
  // Isolated fixtures, never production approvals. Ownership is the runner UID;
  // production root ownership/read-only mounts are a separate deployment check.
  writeFileSync(join(approvals, `${value.platform}.json`), JSON.stringify(value), { mode: 0o600 });
}
function request({ platform = "tiktok", price = form.price, imageBytes = image, confirmed = true, origin = "http://localhost:3080", fetchSite = "same-origin" } = {}) {
  const payload = {
    product: { companySku: "COMPANY-OFFLINE-1", productName: "Offline fixture", source: "lingxing", sourceLabel: "Offline", fetchedAt: new Date().toISOString(), ...form, inventory: [] },
    assets: [{ name: "offline.png", type: "image/png", size: imageBytes.length, role: "main" }],
    configs: { [platform]: { selected: true, storeId: store(platform), listingSku: SKU, price, currency: form.currency, inventory: form.inventory } },
  };
  const body = new FormData();
  body.set("payload", JSON.stringify(payload));
  body.append("files", new Blob([imageBytes], { type: "image/png" }), "offline.png");
  if (confirmed) body.set("confirmed", "yes");
  const headers = { host: "localhost:3080", "sec-fetch-site": fetchSite };
  if (origin !== null) headers.origin = origin;
  return new Request("http://localhost:3080/api/listing/publish", { method: "POST", headers, body });
}
beforeEach(() => {
  previousEnv = Object.fromEntries(managedKeys.map((key) => [key, process.env[key]]));
  for (const key of managedKeys) delete process.env[key];
  Object.assign(process.env, baseEnv);
  directory = mkdtempSync(join(tmpdir(), "publication-route-offline-"));
  approvals = join(directory, "approvals"); state = join(directory, "state");
  mkdirSync(approvals, { mode: 0o700 }); mkdirSync(state, { mode: 0o700 });
  process.env.OPS_LISTING_APPROVALS_DIR = approvals; process.env.OPS_LISTING_STATE_DIR = state;
  calls = []; mode = "verified"; previousFetch = globalThis.fetch;
  globalThis.fetch = async (input, options) => {
    const url = new URL(input), path = url.pathname;
    calls.push({ url, options });
    assert.ok(["https://open-api.tiktokglobalshop.com", "https://openapi.sheincorp.cn"].includes(url.origin));
    assert.equal(options.redirect, "error");
    let data;
    if (path === "/authorization/202309/shops") data = tt({ shops: [{ id: LOTUS, cipher: "offline-cipher" }] });
    else if (path === "/product/202309/images/upload") {
      assert.equal(receipt().status, "prepared");
      if (mode === "image_failure") throw new Error("offline-image-failure");
      data = tt({uri:"tos/new/current-image"});
    }
    else if (path === "/open-api/goods/upload-pic") {
      assert.equal(receipt().status, "prepared");
      data = sh({image_url:"https://img.shein.example/current.jpg"});
    }
    else if (path === "/product/202312/prerequisites") data = tt({ check_results: [{ is_failed: false }] });
    else if (path === "/product/202502/products/search") data = tt({ products: [], total_count: 0, next_page_token: "" });
    else if (path === "/product/202309/products/listing_check") data = tt({ check_result: "PASS" });
    else if (path === "/open-api/openapi-business-backend/query-store-info") data = sh({ storeInfo: { supplierId: 4640053, storeStatus: 1 } });
    else if (path === "/open-api/goods/product/check-publish-permission") data = sh({ canPublishProduct: true });
    else if (path === "/open-api/goods/product/check-supplierSku-repeated") data = sh([{ repeated: false, supplierSku: SKU }]);
    else if (["/product/202309/products", "/open-api/goods/product/publishOrEdit"].includes(path)) {
      assert.equal(receipt().status, "prepared", "durable intent exists before the write");
      if (mode === "timeout") throw new Error("offline-secret-bearing-connection-timeout");
      data = path.includes("publishOrEdit") ? sh({ success: true, spu_name: SPU }) : tt({ product_id: PRODUCT_ID });
    } else if (path === `/product/202309/products/${PRODUCT_ID}`) {
      if (mode === "pending") return { ok: false, status: 503 };
      data = tt({ id: PRODUCT_ID, shop_id: LOTUS, skus: [{ seller_sku: SKU }], status: "PENDING" });
    } else if (path === "/open-api/goods/searchProduct") {
      data = sh(mode === "pending" ? { meta: { count: 0 }, data: [] } : { meta: { count: 1 }, data: [{ spuName: SPU, supplierId: 4640053, skcList: [{ skuList: [{ supplierSku: SKU }] }], status: "PENDING" }] });
    } else assert.fail(`Unexpected mocked path: ${path}`);
    return { ok: true, status: 200, json: async () => structuredClone(data) };
  };
});
afterEach(() => {
  globalThis.fetch = previousFetch;
  for (const [key, value] of Object.entries(previousEnv)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  rmSync(directory, { recursive: true, force: true });
});

for (const scenario of ["no_approval", "expired", "wrong_price", "changed_image", "no_confirmation", "cross_origin", "missing_origin", "cross_site"]) {
  test(`${scenario} reaches the real route but performs zero platform writes`, async () => {
    if (scenario !== "no_approval") {
      const reviewed = plan();
      if (scenario === "expired") reviewed.approval.expiresAt = new Date(Date.now() - 1000).toISOString();
      approve(reviewed);
    }
    const changed = Buffer.from(image); changed[changed.length - 1] ^= 1;
    const response = await POST(request({
      ...(scenario === "wrong_price" ? { price: "24.19" } : {}),
      ...(scenario === "changed_image" ? { imageBytes: changed } : {}),
      ...(scenario === "no_confirmation" ? { confirmed: false } : {}),
      ...(scenario === "cross_origin" ? { origin: "https://attacker.invalid" } : {}),
      ...(scenario === "missing_origin" ? { origin: null } : {}),
      ...(scenario === "cross_site" ? { fetchSite: "cross-site" } : {}),
    }));
    const data = await response.json();
    assert.ok(response.status >= 400);
    assert.equal(data.status, "blocked");
    assert.equal(data.effects.write_state, "not_requested");
    assert.equal(mutations().length, 0);
    assert.equal(calls.length, 0);
    assert.equal(readdirSync(state).length, 0);
  });
}
for (const platform of ["tiktok", "shein"]) {
  for (const field of ["price", "currency", "inventory", "title", "description", "length", "weight", "warehouse"] ) {
    test(`${platform} official ${field} cannot differ from the approved form`, async () => {
      const reviewed = plan(platform), official = reviewed.officialPayload;
      if (platform === "tiktok") {
        if (field === "price") official.skus[0].price.amount = "99.00";
        if (field === "currency") official.skus[0].price.currency = "MXN";
        if (field === "inventory") official.skus[0].inventory[0].quantity = 100;
        if (field === "title") official.title = "Another title";
        if (field === "description") official.description = "Another description";
        if (field === "length") official.package_dimensions.unit = "INCH";
        if (field === "weight") official.package_weight.value = "3";
        if (field === "warehouse") official.skus[0].inventory[0].warehouse_id = "";
      } else {
        const sku = official.skc_list[0].sku_list[0];
        if (field === "price") sku.cost_info.cost_price = "99.00";
        if (field === "currency") sku.cost_info.currency = "MXN";
        if (field === "inventory") sku.stock_info_list[0].inventory_num = 100;
        if (field === "title") official.multi_language_name_list[0].name = "Another title";
        if (field === "description") delete official.multi_language_desc_list;
        if (field === "length") sku.length = "500";
        if (field === "weight") sku.weight = 2;
        if (field === "warehouse") sku.stock_info_list[0].supplier_warehouse_id = "";
      }
      approve(reviewed);
      const response = await POST(request({ platform }));
      const data = await response.json();
      assert.ok(response.status >= 400);
      assert.equal(data.effects.write_state, "not_requested");
      assert.equal(calls.length, 0);
      assert.equal(readdirSync(state).length, 0);
    });
  }
  test(`${platform} approved request creates once, verifies receipt, and duplicate click never writes`, async () => {
    approve(plan(platform));
    const response = await POST(request({ platform }));
    const data = await response.json();
    assert.equal(response.status, 200);
    assert.equal(data.status, "submitted", JSON.stringify(data));
    assert.equal(data.results[0].status, "submitted_verified");
    assert.equal(data.audit_approved, false);
    assert.equal(mutations().length, 1);
    const saved = receipt();
    assert.equal(saved.status, "verified");
    assert.equal(saved.remoteId, platform === "tiktok" ? PRODUCT_ID : SPU);
    if (platform === "tiktok") assert.equal(JSON.parse(mutations()[0].options.body).idempotency_key, saved.idempotencyKey);
    const callCount = calls.length;
    const duplicate = await (await POST(request({ platform }))).json();
    assert.equal(duplicate.results[0].status, "blocked");
    assert.equal(mutations().length, 1);
    assert.equal(calls.length, callCount);
  });
  test(`${platform} create timeout is persisted unknown and cannot retry`, async () => {
    mode = "timeout"; approve(plan(platform));
    const data = await (await POST(request({ platform }))).json();
    assert.equal(data.results[0].status, "outcome_unknown", JSON.stringify(data));
    assert.equal(data.effects.write_state, "outcome_unknown");
    assert.doesNotMatch(JSON.stringify(data), /offline-secret-bearing/);
    assert.equal(receipt().status, "outcome_unknown");
    assert.equal(mutations().length, 1);
    await POST(request({ platform }));
    assert.equal(mutations().length, 1);
  });
  test(`${platform} delayed readback keeps submitted receipt and blocks another create`, async () => {
    mode = "pending"; approve(plan(platform));
    const data = await (await POST(request({ platform }))).json();
    assert.equal(data.results[0].status, "submitted_pending_readback", JSON.stringify(data));
    assert.equal(data.effects.write_state, "submitted");
    assert.equal(receipt().status, "submitted");
    assert.equal(mutations().length, 1);
    await POST(request({ platform }));
    assert.equal(mutations().length, 1);
  });
}

function directTemplate(platform) {
  const value = plan(platform);
  delete value.approval; delete value.formBindings; delete value.assetSha256; delete value.listingSku;
  if (platform === "shein") {
    value.officialPayload.product_attribute_list = [{attribute_id: 101, attribute_value_id: 201}];
    value.officialPayload.site_list = [{main_site:"shein",sub_site_list:["us"]}];
    const skc = value.officialPayload.skc_list[0];
    skc.sale_attribute = {attribute_id: 102,attribute_value_id: 202};
    skc.sku_list[0].sale_attribute_list = [{attribute_id: 103,attribute_value_id: 203}];
  }
  approve(value);
}
for (const platform of ["tiktok", "shein"]) {
  test(`${platform} direct submit needs no preflight call or admin approval and binds current price/images`, async () => {
    process.env.OPS_LISTING_MODE = "direct";
    directTemplate(platform);
    const data = await (await POST(request({platform,price:"29.00"}))).json();
    assert.equal(data.results[0].status, "submitted_verified", JSON.stringify(data));
    assert.equal(data.audit_approved, false);
    const creates = mutations().filter(call => !/upload/.test(call.url.pathname));
    assert.equal(creates.length, 1);
    const sent = JSON.parse(creates[0].options.body);
    assert.equal(platform === "tiktok" ? sent.skus[0].price.amount : sent.skc_list[0].sku_list[0].cost_info.cost_price, "29.00");
    assert.ok(JSON.stringify(sent).includes(platform === "tiktok" ? "tos/new/current-image" : "https://img.shein.example/current.jpg"));
    assert.equal(receipt().executionMode, "direct");
    const count = calls.length;
    await POST(request({platform,price:"30.00"}));
    assert.equal(calls.length, count, "duplicate creates and duplicate image uploads are prevented");
  });
}
test("direct missing classification reports actual missing data without upload or fake approval", async () => {
  process.env.OPS_LISTING_MODE = "direct";
  const data = await (await POST(request())).json();
  assert.equal(data.results[0].status, "blocked");
  assert.match(data.results[0].message, /类目.*发货仓.*属性/);
  assert.equal(calls.length, 0);
  assert.equal(readdirSync(state).length, 0);
});
test("direct submission retains same-origin and explicit confirmation boundaries", async () => {
  process.env.OPS_LISTING_MODE = "direct"; directTemplate("tiktok");
  for (const options of [{confirmed:false},{origin:"https://attacker.invalid"}]) {
    assert.ok((await POST(request(options))).status >= 400);
  }
  assert.equal(calls.length, 0);
});
test("direct uncertain create cannot be retried even after price changes", async () => {
  process.env.OPS_LISTING_MODE = "direct"; directTemplate("tiktok"); mode = "timeout";
  const data = await (await POST(request())).json();
  assert.equal(data.results[0].status, "outcome_unknown");
  assert.equal(receipt().status, "outcome_unknown");
  const count = calls.length; mode = "verified";
  await POST(request({price:"30.00"})); assert.equal(calls.length, count);
});
test("direct failed image preparation can be corrected with archived audit and no duplicate product", async () => {
  process.env.OPS_LISTING_MODE = "direct"; directTemplate("tiktok"); mode = "image_failure";
  const failed = await (await POST(request())).json();
  assert.equal(failed.results[0].status, "blocked");
  assert.equal(receipt().status, "rejected");
  assert.equal(mutations().filter(call => !/upload/.test(call.url.pathname)).length, 0);
  mode = "verified";
  const fixed = await (await POST(request())).json();
  assert.equal(fixed.results[0].status, "submitted_verified", JSON.stringify(fixed));
  assert.equal(readdirSync(join(state,"rejected-attempts")).length, 1);
  assert.equal(mutations().filter(call => !/upload/.test(call.url.pathname)).length, 1);
});
