import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const STORE = "7494550958964049423";
const source = readFileSync(new URL("../lib/listing/validation.ts", import.meta.url), "utf8");
const code = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
const module = { exports: {} };
runInNewContext(code, { module, exports: module.exports, Date, require: (id) => {
  assert.ok(["./registry", "./registry.ts"].includes(id), `Unexpected validation dependency ${id}`);
  return { getConnections: () => [{ id: "tiktok", name: "TikTok", stores: [{ id: STORE, name: "Lotus Bloom", preflightEnabled: true, publishEnabled: false }] }] };
} });
const { validateListing } = module.exports;
function fixture() {
  return { product: { companySku: "OFFLINE-COMPANY", title: "Complete English title", description: "Complete description", source: "lingxing", packageLengthCm: 12, packageWidthCm: 10, packageHeightCm: 3, packageWeightG: 80,
    inventory: [{ warehouseCode: "FIXTURE", warehouseName: "Fixture warehouse", available: 0, fetchedAt: new Date().toISOString() }] },
    assets: [{ name: "fixture.png", type: "image/png", size: 68, role: "main" }],
    configs: { tiktok: { selected: true, storeId: STORE, listingSku: "OFFLINE-SKU", price: "12.30", inventory: "0", currency: "USD" } } };
}
const blockers = (data, phase = "preflight") => validateListing(data, phase).filter((issue) => issue.severity === "BLOCKING");

test("explicit zero inventory is valid during read-only preflight", () => {
  const data = fixture(); assert.equal(blockers(data).length, 0);
  assert.ok(validateListing(data, "preflight").some((issue) => issue.severity === "INFO" && /正式发布仍待验收/.test(issue.message)));
  assert.equal(data.configs.tiktok.inventory, "0");
});
for (const inventory of ["", " ", "-1", "1.5", "1e2", "NaN", "Infinity", "9007199254740992", undefined, null, 0]) {
  test(`missing or invalid inventory is never silently converted to zero: ${JSON.stringify(inventory)}`, () => {
    const data = fixture(); data.configs.tiktok.inventory = inventory;
    assert.ok(blockers(data).some((issue) => /发布库存/.test(issue.message)));
    assert.equal(data.configs.tiktok.inventory, inventory);
  });
}
for (const price of ["", " ", "0", "-1", "1.234", "1e2", "NaN", "Infinity", undefined, null, 12.3]) {
  test(`price must be an explicit positive decimal amount: ${JSON.stringify(price)}`, () => {
    const data = fixture(); data.configs.tiktok.price = price;
    assert.ok(blockers(data).some((issue) => /售价/.test(issue.message)));
  });
}
test("first asset must be the sole main image and the rest must be detail images", () => {
  for (const roles of [[], ["detail"], ["main", "main"], ["detail", "main"], ["main", "unknown"]]) {
    const data = fixture(); data.assets = roles.map((role, index) => ({ ...data.assets[0], name: `${index}.png`, role }));
    assert.ok(blockers(data).length > 0);
  }
  const data = fixture(); data.assets.push({ ...data.assets[0], name: "detail.png", role: "detail" });
  assert.equal(blockers(data).length, 0);
});
for (const size of [0, -1, 1.5, 3 * 1024 * 1024 + 1, NaN, undefined]) test(`invalid image size is blocking: ${size}`, () => {
  const data = fixture(); data.assets[0].size = size;
  assert.ok(blockers(data).some((issue) => /非空/.test(issue.message)));
});
test("image count and MIME restrictions cannot be bypassed by metadata", () => {
  const tooMany = fixture(); tooMany.assets = Array.from({ length: 11 }, (_, index) => ({ ...tooMany.assets[0], role: index ? "detail" : "main" }));
  assert.ok(blockers(tooMany).some((issue) => /最多上传/.test(issue.message)));
  for (const type of ["text/html", "image/svg+xml", "application/octet-stream", ""]) {
    const data = fixture(); data.assets[0].type = type;
    assert.ok(blockers(data).some((issue) => /不是支持/.test(issue.message)));
  }
});
test("packaging dimensions and weight must be finite positive numbers", () => {
  for (const key of ["packageLengthCm", "packageWidthCm", "packageHeightCm", "packageWeightG"]) {
    for (const value of [0, -1, "2", undefined, NaN, Infinity]) {
      const data = fixture(); data.product[key] = value; assert.ok(blockers(data).some((issue) => /包装/.test(issue.message)));
    }
  }
});
test("required product fields and known channel/store identity remain blocking", () => {
  for (const field of ["companySku", "title", "description"]) {
    const data = fixture(); data.product[field] = " "; assert.ok(blockers(data).length > 0);
  }
  for (const mutate of [(data) => data.configs.tiktok.storeId = "wrong", (data) => data.configs.tiktok.listingSku = " ",
    (data) => data.configs.tiktok.currency = "MXN", (data) => data.configs = {}, (data) => data.configs = { unknown: data.configs.tiktok }]) {
    const data = fixture(); mutate(data); assert.ok(blockers(data).length > 0);
  }
});
test("read-only preflight eligibility is never treated as publication authorization", () => {
  const data = fixture(); assert.equal(blockers(data, "preflight").length, 0);
  assert.ok(blockers(data, "publish").some((issue) => /授权核验/.test(issue.message)));
});
test("missing and stale inventory snapshots are visible warnings without fabricating stock", () => {
  const data = fixture(); data.product.inventory = [];
  assert.ok(validateListing(data, "preflight").some((issue) => issue.severity === "WARNING" && /实时库存/.test(issue.message)));
  assert.equal(data.product.inventory.length, 0);
  data.product.inventory = [{ fetchedAt: new Date(Date.now() - 11 * 60 * 1000).toISOString(), available: 0 }];
  assert.ok(validateListing(data, "preflight").some((issue) => issue.severity === "WARNING" && /超过 10 分钟/.test(issue.message)));
  assert.equal(data.product.inventory[0].available, 0);
});
