import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { createDecipheriv, createHash } from "node:crypto";
import ts from "typescript";

const require = createRequire(import.meta.url);
const demoEnv = { LX_APP_ID: "0123456789abcdef", LX_APP_SECRET: "offline-fixture-secret" };

// Compile the production module unchanged, replacing only its I/O dependencies.
function load({ env = demoEnv, records = {}, fetch } = {}) {
  const context = { process: { env }, Buffer, URL, AbortSignal, structuredClone, fetch };
  const compile = (name, dependencies) => {
    const source = readFileSync(new URL(`../lib/listing/${name}.ts`, import.meta.url), "utf8");
    const code = ts.transpileModule(source, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
    }).outputText;
    const module = { exports: {} };
    runInNewContext(code, {
      ...context, module, exports: module.exports,
      require: (id) => Object.hasOwn(dependencies, id) ? dependencies[id] : require(id),
    }, { filename: `${name}.js` });
    return module.exports;
  };
  const credentials = compile("credentials", {});
  return compile("lingxing", { "./credentials": credentials, "@/app/data/listing_product_cache.json": { records } });
}

function api(data, inspect = () => {}) {
  let calls = 0;
  return async (url, options) => {
    inspect(url, options, calls++);
    const payload = url.pathname.includes("access-token")
      ? { code: 0, data: { access_token: "offline-access-token" } }
      : { code: 0, data };
    return { ok: true, status: 200, text: async () => JSON.stringify(payload) };
  };
}

const cached = {
  companySku: "ABC-123", productName: "Previously verified product", source: "workspace-cache",
  sourceLabel: "old", fetchedAt: "2026-09-01T00:00:00Z", title: "", description: "",
  inventory: [{ warehouseCode: "ONE", warehouseName: "One", available: 3, fetchedAt: "2026-09-01T00:00:00Z" }],
  warnings: ["Original warning"],
};

test("exact requested SKU is selected rather than the first API result; body is correctly signed", async () => {
  const { lookupProduct } = load({ fetch: api([
    { sku: "WRONG-1", product_name: "Wrong product" },
    { sku: "ABC-123", product_name: "Correct product", purchase_price: 12.5 },
  ], (url, options, call) => {
    assert.equal(options.redirect, "error");
    assert.equal(options.cache, "no-store");
    if (!call) return;
    assert.equal(options.body, '{"sku":"ABC-123"}');
    const params = Object.fromEntries(url.searchParams);
    const decipher = createDecipheriv("aes-128-ecb", Buffer.from(demoEnv.LX_APP_ID), null);
    const signedDigest = Buffer.concat([decipher.update(Buffer.from(params.sign, "base64")), decipher.final()]).toString();
    const expected = createHash("md5").update(`access_token=offline-access-token&app_key=${demoEnv.LX_APP_ID}&sku=ABC-123&timestamp=${params.timestamp}`).digest("hex").toUpperCase();
    assert.equal(signedDigest, expected);
  }) });
  const product = await lookupProduct(" abc-123 ");
  assert.equal(product.companySku, "ABC-123");
  assert.equal(product.productName, "Correct product");
  assert.equal(product.costCny, 12.5);
  assert.equal(product.msku, undefined);
  assert.match(product.warnings.join(" "), /平台 SKU 保持空白/);
});

test("missing, different, ambiguous and conflicting SKU identities are rejected", async () => {
  for (const data of [
    [{ sku: "OTHER-SKU" }], { sku: "OTHER-SKU" }, { product_name: "No identity" },
    { records: [{ company_sku: "OTHER-SKU" }] },
    { sku: "ABC-123", local_sku: "OTHER-SKU" },
    [{ sku: "ABC-123" }, { company_sku: "ABC-123" }],
  ]) {
    const { lookupProduct, ProductLookupError } = load({ fetch: api(data) });
    await assert.rejects(lookupProduct("ABC-123"), (error) => error instanceof ProductLookupError
      && (error.status === 404 || (error.status === 502 && /多个相同 SKU/.test(error.message))));
  }
});

test("missing inventory remains absent while genuine zero stock is preserved", async () => {
  const empty = load({ fetch: api({ sku: "ABC-123" }) });
  const emptyProduct = await empty.lookupProduct("ABC-123");
  assert.equal(emptyProduct.inventory.length, 0);
  assert.match(emptyProduct.warnings.join(" "), /未返回仓库库存/);
  const stocks = load({ fetch: api({ sku: "ABC-123", inventory_list: [
    { warehouse_code: "ZERO", available: 0 },
    { warehouse_code: "EMPTY", available: "" },
    { warehouse_code: "MISSING" },
  ] }) });
  const product = await stocks.lookupProduct("ABC-123");
  assert.equal(product.inventory.length, 1);
  assert.equal(product.inventory[0].warehouseCode, "ZERO");
  assert.equal(product.inventory[0].available, 0);
});

test("official productInfo gross weight remains in grams and official RMB cost takes priority", async () => {
  // Synthetic offline values exercise the API schema, not this SKU's live measurements.
  const { lookupProduct } = load({ fetch: api({
    sku: "TO-LS-01", cg_product_gross_weight: "1250.50", cg_product_net_weight: "900.00", cg_box_weight: "18.00",
    cg_price: "24.7800", purchase_price: 99, package_weight_g: 555,
    cg_package_length: "30.00", cg_package_width: "20.00", cg_package_height: "10.00",
  }) });
  const product = await lookupProduct("TO-LS-01");
  assert.equal(product.source, "lingxing");
  assert.equal(product.packageWeightG, 1250.5);
  assert.equal(product.costCny, 24.78);
  assert.equal(product.packageLengthCm, 30);
  assert.equal(product.packageWidthCm, 20);
  assert.equal(product.packageHeightCm, 10);
  assert.doesNotMatch(product.warnings.join(" "), /未返回有效的单品毛重/);
});

test("invalid or absent gross weight is not replaced with net weight or carton kilograms", async () => {
  for (const cg_product_gross_weight of [undefined, null, "", " ", "0.00", 0, -1, "not-a-weight", "Infinity", true, [1250], { value: 1250 }]) {
    const { lookupProduct } = load({ fetch: api({
      sku: "TO-LS-01", cg_product_gross_weight, cg_product_net_weight: "900.00", cg_box_weight: "18.00",
    }) });
    const product = await lookupProduct("TO-LS-01");
    assert.equal(product.packageWeightG, undefined, `invalid gross weight ${JSON.stringify(cg_product_gross_weight)}`);
    assert.match(product.warnings.join(" "), /单品毛重（g）/);
    assert.match(product.warnings.join(" "), /净重或整箱重量不能作为发货重量/);
  }
});

test("previous gram-weight aliases and purchase-cost aliases remain supported", async () => {
  for (const field of ["cg_package_weight", "package_weight_g", "packageWeightG", "gross_weight"]) {
    const { lookupProduct } = load({ fetch: api({
      sku: "TO-LS-01", cg_product_gross_weight: "", [field]: "420.25", cost_price: "15.50",
    }) });
    const product = await lookupProduct("TO-LS-01");
    assert.equal(product.packageWeightG, 420.25, field);
    assert.equal(product.costCny, 15.5);
    assert.doesNotMatch(product.warnings.join(" "), /未返回有效的单品毛重/);
  }
});

test("record wrappers and company_sku identity are supported", async () => {
  for (const key of ["list", "records", "items"]) {
    const { lookupProduct } = load({ fetch: api({ [key]: [{ company_sku: "ABC-123", product_name: "Correct" }] }) });
    assert.equal((await lookupProduct("ABC-123")).productName, "Correct");
  }
});

test("only the documented pilot alias is used and contradictory mapping is withheld", async () => {
  const { lookupProduct } = load({ fetch: api({ sku: "HO-SNX-03-2PCS" }) });
  assert.equal((await lookupProduct("HO-SNX-03-2PCS")).msku, "ZZ0064");
  const conflict = load({ fetch: api({ sku: "HO-SNX-03-2PCS", msku: "OTHER-PLATFORM-SKU" }) });
  const product = await conflict.lookupProduct("HO-SNX-03-2PCS");
  assert.equal(product.msku, undefined);
  assert.match(product.warnings.join(" "), /不一致/);
});

test("upstream message or transport failure never exposes secret/token/URL details", async () => {
  for (const fetch of [
    async () => { throw new Error("https://example.invalid/?appSecret=private-fixture&access_token=private-token"); },
    async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ code: 503, message: "private-fixture private-token", data: { access_token: "offline-access-token" } }) }),
  ]) {
    const { lookupProduct } = load({ fetch });
    await assert.rejects(lookupProduct("ABC-123"), (error) => error.status === 502 && !/private-fixture|private-token|https:/.test(error.message));
  }
});

test("fallback is explicitly non-live and preserves original watermark/inventory without mutation", async () => {
  const { lookupProduct } = load({ records: { "ABC-123": cached }, fetch: async () => { throw new Error("secret-bearing-url"); } });
  const product = await lookupProduct("ABC-123");
  assert.equal(product.source, "workspace-cache");
  assert.match(product.sourceLabel, /非实时/);
  assert.equal(product.fetchedAt, cached.fetchedAt);
  assert.equal(product.inventory[0].available, 3);
  assert.match(product.warnings[0], /实时查询失败/);
  assert.doesNotMatch(product.warnings.join(" "), /secret-bearing-url/);
  assert.equal(cached.warnings.length, 1);
});

test("missing credentials are transparent and mismatched cache identities cannot be used", async () => {
  const { lookupProduct } = load({ env: {}, records: { "ABC-123": cached } });
  assert.match((await lookupProduct("ABC-123")).warnings[0], /凭据未配置/);
  const mismatched = load({ env: {}, records: { "ABC-123": { ...cached, companySku: "OTHER-SKU" } } });
  await assert.rejects(mismatched.lookupProduct("ABC-123"), (error) => error.status === 503);
});

test("read-only credential files take precedence; a missing file never falls back to env", async () => {
  const dir = mkdtempSync(join(tmpdir(), "listing-credentials-test-"));
  try {
    const idFile = join(dir, "id");
    const secretFile = join(dir, "secret");
    writeFileSync(idFile, `${demoEnv.LX_APP_ID}\n`, { mode: 0o600 });
    writeFileSync(secretFile, "offline-file-secret\n", { mode: 0o600 });
    const env = { LX_APP_ID: "wrong-env", LX_APP_SECRET: "wrong-env", LX_APP_ID_FILE: idFile, LX_APP_SECRET_FILE: secretFile };
    const { lookupProduct } = load({ env, fetch: api({ sku: "ABC-123" }, (url, _options, call) => {
      if (call) return;
      assert.equal(url.searchParams.get("appId"), demoEnv.LX_APP_ID);
      assert.equal(url.searchParams.get("appSecret"), "offline-file-secret");
    }) });
    assert.equal((await lookupProduct("ABC-123")).source, "lingxing");
    const missing = load({ env: { ...demoEnv, LX_APP_SECRET_FILE: join(dir, "missing") }, fetch: () => assert.fail("must not fetch without file credentials") });
    await assert.rejects(missing.lookupProduct("ABC-123"), (error) => error.status === 503);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
