import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, mkdtempSync, writeFileSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { createHash } from "node:crypto";
import ts from "typescript";

const require = createRequire(import.meta.url);
const source = readFileSync(new URL("../lib/listing/direct-publication.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
class PublicationError extends Error { constructor(code, message) { super(message); this.code = code; } }
const LOTUS = "7494550958964049423", SHEIN = "4640053";
const intent = (platform = "tiktok") => ({ platform, storeId: platform === "tiktok" ? LOTUS : SHEIN, companySku: "COMPANY-1" });
function fixture(platform = "tiktok") {
  const officialPayload = platform === "tiktok" ? {
    category_id: "600758", category_version: "v2", product_attributes: [{ id: "101395", values: [{ id: "1000059" }] }],
    title: "OLD TITLE", description: "OLD DESCRIPTION", idempotency_key: "OLD KEY", product_id: "OLD PRODUCT",
    main_images: [{ uri: "OLD IMAGE" }], secret_like_extra: "NEVER COPY", package_weight: { value: "999", unit: "KILOGRAM" },
    skus: [{ seller_sku: "OLD SKU", price: { amount: "999", currency: "CNY" }, inventory: [{ warehouse_id: "7647179001883166484", quantity: 999 }] }],
  } : {
    category_id: 13608, product_type_id: 10347, product_attribute_list: [{ attribute_id: 160, attribute_value_id: 532 }],
    multi_language_name_list: [{ language: "en", name: "OLD TITLE" }], multi_language_desc_list: [{ language: "en", name: "OLD DESCRIPTION" }],
    site_list: [{ main_site: "shein", sub_site_list: ["shein-us"] }], is_spu_pic: false, spu_name: "OLD SPU", secret_like_extra: "NEVER COPY",
    skc_list: [{ skc_name: "OLD SKC", supplier_code: "OLD SKU", sale_attribute: { attribute_id: 27, attribute_value_id: 739 }, shelf_way: 1,
      image_info: { image_info_list: [1, 2, 5].map((image_type) => ({ image_type, image_url: "https://old.example/image" })) },
      sku_list: [{ supplier_sku: "OLD SKU", sku_code: "OLD CODE", weight: 999,
        sale_attribute_list: [{ attribute_id: 87, attribute_value_id: 474 }], cost_info: { cost_price: "999", currency: "CNY" },
        stock_info_list: [{ inventory_num: 999, supplier_warehouse_id: "PS5768514859", supplier_warehouse_name: "Harry 91708" }] }],
    }],
  };
  return { schemaVersion: 1, ...intent(platform), listingSku: "OLD SKU", approval: { status: "approved", reviewedBy: "old", reviewedAt: "2020-01-01T00:00:00Z", expiresAt: "2020-01-02T00:00:00Z" }, officialPayload };
}
function setup(t, template = fixture()) {
  const directory = mkdtempSync(join(tmpdir(), "direct-publication-test-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const legacy = join(directory, "legacy"), templates = join(directory, "templates");
  mkdirSync(legacy); mkdirSync(templates);
  if (template) writeFileSync(join(legacy, "old.json"), JSON.stringify(template));
  const module = { exports: {} };
  runInNewContext(compiled, { module, exports: module.exports, Uint8Array, structuredClone,
    process: { env: { OPS_LISTING_APPROVALS_DIR: legacy, OPS_LISTING_TEMPLATES_DIR: templates } },
    require: (name) => name === "./publication-adapters.ts" ? { PublicationError, uploadPublicationImages: async () => assert.fail("Unexpected real uploader") } : require(name),
  });
  return { ...module.exports, directory, legacy, templates };
}
function request(platform = "tiktok") {
  const files = ["main.png", "detail.png"].map((name, index) => ({ name, type: "image/png", bytes: Uint8Array.from([index + 1, 2, 3]) }));
  const target = { selected: true, storeId: intent(platform).storeId, listingSku: "NEW-SKU", price: "29.00", currency: "USD", inventory: "7" };
  const payload = { product: { companySku: "COMPANY-1", title: "New title", description: "New description", packageLengthCm: 10, packageWidthCm: 8, packageHeightCm: 5, packageWeightG: 120, inventory: [] },
    assets: files.map((file, index) => ({ name: file.name, type: file.type, size: file.bytes.length, role: index ? "detail" : "main" })), configs: { [platform]: target } };
  return { payload, target, platform, files };
}
const clean = (value) => JSON.parse(JSON.stringify(value));
function uploader(calls = []) { return async (target, files) => { calls.push({ target, files }); return files.map((file, index) => ({ name: file.name, sha256: createHash("sha256").update(file.bytes).digest("hex"),
  ...(target.platform === "tiktok" ? { uri: `tos/current/${index}` } : { url: `https://current.example/${index}`, imageType: file.imageType }) })); }; }

test("same company legacy classification is reusable after approval expiry and new listing SKU", async (t) => {
  const old = fixture(); old.officialPayload.product_attributes[0].old_price = "NEVER COPY";
  old.officialPayload.product_attributes[0].values[0].old_image = "OLD IMAGE";
  old.officialPayload.skus[0].sales_attributes = [{ id: "10001", value_id: "10002", sku_img: "OLD IMAGE", cost: "NEVER COPY" }];
  const system = setup(t, old), template = await system.loadPublicationTemplate(intent());
  assert.equal(Object.isFrozen(template.officialPayload), true);
  assert.doesNotMatch(JSON.stringify(template), /OLD|999|NEVER COPY|approval|price/);
  const result = await system.prepareDirectPublication({ ...request(), template }, uploader());
  assert.equal(result.officialPayload.skus[0].seller_sku, "NEW-SKU");
  assert.equal(result.officialPayload.skus[0].price.amount, "29.00");
  assert.equal(result.officialPayload.skus[0].inventory[0].quantity, 7);
  assert.equal(result.officialPayload.title, "New title");
  assert.equal(result.officialPayload.description, "New description");
  assert.equal(result.officialPayload.package_weight.value, "0.12");
  assert.equal(result.officialPayload.package_dimensions.length, "10");
  assert.equal(result.officialPayload.main_images[0].uri, "tos/current/0");
  assert.equal(result.assetSha256.length, 2);
  assert.doesNotMatch(JSON.stringify(result), /OLD|999|NEVER COPY|approval/);
});

test("missing template explains real required fields, never requests approval", async (t) => {
  const system = setup(t, null);
  await assert.rejects(system.loadPublicationTemplate(intent()), (error) => error.code === "blocked" && /末级类目、发货仓和必填属性/.test(error.message) && !/审核计划|管理员|批准/.test(error.message));
});

test("templates cannot cross company SKU, platform or shop", async (t) => {
  const system = setup(t), loaded = await system.loadPublicationTemplate(intent());
  await assert.rejects(system.loadPublicationTemplate({ ...intent(), companySku: "TO-LS-01" }), /TO-LS-01/);
  await assert.rejects(system.loadPublicationTemplate({ ...intent(), storeId: "wrong-shop" }), /未接入/);
  const changed = request(); changed.payload.product.companySku = "TO-LS-01";
  await assert.rejects(system.prepareDirectPublication({ ...changed, template: loaded }, uploader()), /不一致/);
  await assert.rejects(system.prepareDirectPublication({ ...request(), template: { ...loaded } }, uploader()), /不一致/);
});

test("symlinks and arbitrary JSON cannot supply templates", async (t) => {
  const system = setup(t, null), external = join(system.directory, "outside.json");
  writeFileSync(external, JSON.stringify(fixture())); symlinkSync(external, join(system.templates, "linked.json"));
  writeFileSync(join(system.templates, "unrelated.json"), JSON.stringify({ officialPayload: fixture().officialPayload }));
  await assert.rejects(system.loadPublicationTemplate(intent()), /尚缺/);
});

test("identical static templates deduplicate, different classification requires explicit selection", async (t) => {
  const system = setup(t), second = fixture(); second.listingSku = "another-old"; second.officialPayload.title = "another-old";
  writeFileSync(join(system.legacy, "second.json"), JSON.stringify(second));
  assert.equal((await system.loadPublicationTemplate(intent())).officialPayload.category_id, "600758");
  second.officialPayload.category_id = "12345";
  writeFileSync(join(system.legacy, "second.json"), JSON.stringify(second));
  await assert.rejects(system.loadPublicationTemplate(intent()), /不同的平台类目/);
});

test("explicit template directory takes precedence over legacy approval storage", async (t) => {
  const system = setup(t), explicit = fixture(); explicit.officialPayload.category_id = "12345";
  writeFileSync(join(system.templates, "product.json"), JSON.stringify(explicit));
  assert.equal((await system.loadPublicationTemplate(intent())).officialPayload.category_id, "12345");
});

test("SHEIN binds fresh supply price and copies main image into separately uploaded required square role", async (t) => {
  const system = setup(t, fixture("shein")), calls = [];
  const result = await system.prepareDirectPublication(request("shein"), uploader(calls));
  const sku = result.officialPayload.skc_list[0].sku_list[0];
  assert.equal(sku.supplier_sku, "NEW-SKU"); assert.equal(sku.cost_info.cost_price, "29.00"); assert.equal(sku.weight, 120);
  assert.equal(sku.stock_info_list[0].inventory_num, 7); assert.equal(sku.stock_info_list[0].supplier_warehouse_id, "PS5768514859");
  assert.deepEqual(clean(calls[0].files.map((file) => file.imageType)), [1, 2, 5]);
  assert.equal(result.assetSha256.length, 2); assert.equal(result.officialPayload.skc_list[0].image_info.image_info_list.length, 3);
  assert.equal(result.officialPayload.multi_language_name_list[0].name, "New title");
  assert.doesNotMatch(JSON.stringify(result), /OLD|999|NEVER COPY|approval|price_info/);
});

test("missing SHEIN attributes and unsupported retail mode fail before any image upload", async (t) => {
  for (const mutate of [(value) => delete value.officialPayload.product_attribute_list, (value) => value.officialPayload.skc_list[0].sku_list[0].price_info_list = [], (value) => value.officialPayload.is_spu_pic = true]) {
    const value = fixture("shein"); mutate(value); const system = setup(t, value), calls = [];
    await assert.rejects(system.prepareDirectPublication(request("shein"), uploader(calls)));
    assert.equal(calls.length, 0);
  }
});

test("multi-warehouse quantities come only from mapped snapshots with exact total, never copied to every warehouse", async (t) => {
  const template = fixture(); template.officialPayload.skus[0].inventory.push({ warehouse_id: "7647177194612655892", quantity: 999 });
  const system = setup(t, template), input = request(), calls = [];
  await assert.rejects(system.prepareDirectPublication(input, uploader(calls)), /分仓库存/); assert.equal(calls.length, 0);
  input.payload.product.inventory = [{ warehouseCode: "XUNI", available: 3 }, { warehouseCode: "MA02072", available: 4 }];
  const result = await system.prepareDirectPublication(input, uploader(calls));
  assert.deepEqual(clean(result.officialPayload.skus[0].inventory), [{ warehouse_id: "7647179001883166484", quantity: 3 }, { warehouse_id: "7647177194612655892", quantity: 4 }]);
  input.target.inventory = "8";
  await assert.rejects(system.prepareDirectPublication(input, uploader()), /合计不一致/);
});

test("invalid current form or image mismatch fails before any remote uploads", async (t) => {
  const system = setup(t);
  for (const mutate of [(input) => input.target.inventory = "-1", (input) => input.target.price = "0", (input) => input.payload.product.packageWeightG = 0, (input) => input.payload.assets[0].name = "other.png", (input) => input.payload.assets[1].role = "main"]) {
    const input = request(), calls = []; mutate(input);
    await assert.rejects(system.prepareDirectPublication(input, uploader(calls))); assert.equal(calls.length, 0);
  }
});

test("mismatched uploaded bytes or platform identifiers cannot become a create payload", async (t) => {
  const system = setup(t);
  await assert.rejects(system.prepareDirectPublication(request(), async (_target, files) => files.map((file) => ({ name: file.name, sha256: "f".repeat(64), uri: "tos/wrong" }))), /回执与当前图片不一致/);
  await assert.rejects(system.prepareDirectPublication(request(), async (target, files) => (await uploader()(target, files)).map((image) => ({ ...image, uri: "https://untrusted.example/image" }))), /有效 URI/);
});

test("missing legacy category version remains absent instead of silently changing the category namespace", async (t) => {
  const legacy = fixture(); delete legacy.officialPayload.category_version;
  const system = setup(t, legacy), template = await system.loadPublicationTemplate(intent());
  assert.equal(Object.hasOwn(template.officialPayload, "category_version"), false);
  const result = await system.prepareDirectPublication({...request(), template}, uploader());
  assert.equal(Object.hasOwn(result.officialPayload, "category_version"), false);
});
