import test, { beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { runChannelPreflights } from "../lib/listing/platform-preflight.ts";

const LOTUS = "7494550958964049423", SHEIN = "4640053", SKU = "QA-SKU";
const names = ["TIKTOK_APP_KEY", "TIKTOK_APP_SECRET", "TIKTOK_LOTUS_ACCESS_TOKEN", "TIKTOK_LOTUS_SHOP_CIPHER", "SHEIN_STORE_A_OPEN_KEY_ID", "SHEIN_STORE_A_SECRET_KEY", "TIKTOK_API_BASE", "SHEIN_API_BASE_URL"];
let previous, originalFetch, calls, queued;
const shops = { code: 0, data: { shops: [{ id: LOTUS, cipher: "fixture-cipher" }] } };
const prerequisite = { code: 0, data: { check_results: [{ is_failed: false }] } };
const search = (products = [], total = products.length, next) => ({ code: 0, data: { products, total_count: total, ...(next === undefined ? {} : { next_page_token: next }) } });
const product = (id, sku) => ({ id, skus: [{ seller_sku: sku }] });
const sheinIdentity = { code: "0", info: { storeProductQuota: { totalLimit: 9999, availableLimit: 9990, usedQuota: 9 }, storeInfo: { supplierId: 4640053, storeName: "yipaneima", storeStatus: 1 } } };
const permission = { code: "0", info: { canPublishProduct: true } };
const repeated = (value) => ({ code: "0", info: [{ repeated: value, supplierSku: SKU }] });

beforeEach(() => {
  previous = new Map();
  for (const name of names.flatMap((name) => [name, `${name}_FILE`])) {
    previous.set(name, process.env[name]); delete process.env[name];
  }
  Object.assign(process.env, { TIKTOK_APP_KEY: "fixture-app-key", TIKTOK_APP_SECRET: "fixture-secret", TIKTOK_LOTUS_ACCESS_TOKEN: "fixture-token",
    TIKTOK_LOTUS_SHOP_CIPHER: "fixture-cipher", SHEIN_STORE_A_OPEN_KEY_ID: "fixture-open", SHEIN_STORE_A_SECRET_KEY: "fixture-shein-secret" });
  originalFetch = globalThis.fetch; calls = []; queued = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: new URL(url), options });
    assert.equal(options.redirect, "error");
    assert.ok(options.signal instanceof AbortSignal);
    if (!queued.length) throw new Error("Unexpected fixture request");
    const next = queued.shift();
    if (next instanceof Error) throw next;
    return { ok: true, status: 200, json: async () => structuredClone(next) };
  };
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  for (const [name, value] of previous) {
    if (value === undefined) delete process.env[name]; else process.env[name] = value;
  }
});

async function run(platform = "tiktok", store = platform === "tiktok" ? LOTUS : SHEIN, enabled = true) {
  return runChannelPreflights({ configs: { [platform]: { selected: true, storeId: store, listingSku: SKU } } }, [
    { id: platform, name: platform, stores: [{ id: store, name: platform === "tiktok" ? "Lotus Bloom" : "yipaneima", preflightEnabled: enabled }] },
  ]);
}
function blocked(outcome) {
  assert.equal(outcome.results[0].status, "blocked");
  assert.equal(outcome.issues[0].severity, "BLOCKING");
  assert.notEqual(outcome.results[0].action, "create_candidate");
}

test("TikTok requires identity, permission and a complete empty search", async () => {
  queued.push(shops, prerequisite, search());
  const outcome = await run();
  assert.equal(outcome.results[0].action, "create_candidate");
  assert.deepEqual(calls.map((call) => [call.url.pathname, call.options.method]), [
    ["/authorization/202309/shops", "GET"], ["/product/202312/prerequisites", "GET"], ["/product/202502/products/search", "POST"],
  ]);
  assert.ok(calls.every((call) => call.url.origin === "https://open-api.tiktokglobalshop.com"));
  assert.deepEqual(JSON.parse(calls[2].options.body), { seller_skus: [SKU], status: "ALL" });
});

for (const invalid of [{}, { shops: [] }, { shops: [{ id: LOTUS, cipher: "wrong" }] }, { shops: [{ id: 7494550958964049423, cipher: "fixture-cipher" }] }]) {
  test(`TikTok blocks incomplete or mismatched identity: ${JSON.stringify(invalid)}`, async () => {
    queued.push({ code: 0, data: invalid }); blocked(await run()); assert.equal(calls.length, 1);
  });
}
for (const checks of [undefined, [], [{}], [{ is_failed: "false" }], [{ is_failed: true }]]) {
  test(`TikTok fails closed for prerequisites: ${JSON.stringify(checks)}`, async () => {
    queued.push(shops, { code: 0, data: { check_results: checks } }); blocked(await run()); assert.equal(calls.length, 2);
  });
}
test("TikTok accepts omitted products only for explicit zero total and empty final token", async () => {
  queued.push(shops, prerequisite, { code: 0, data: { total_count: 0, next_page_token: "" } });
  assert.equal((await run()).results[0].action, "create_candidate");
  assert.equal(calls.length, 3);
});
for (const invalid of [{}, { products: [] }, { products: [], total_count: 1 }, { products: [], total_count: 0, next_page_token: "more" },
  { total_count: 0 }, { total_count: 0, next_page_token: null }, { total_count: 0, next_page_token: "more" },
  { total_count: 1, next_page_token: "" }, { total_count: "0", next_page_token: "" }, { products: null, total_count: 0, next_page_token: "" }]) {
  test(`TikTok rejects missing or incomplete duplicate response: ${JSON.stringify(invalid)}`, async () => {
    queued.push(shops, prerequisite, { code: 0, data: invalid }); blocked(await run());
  });
}

test("TikTok follows pages and preserves long string product IDs", async () => {
  const id = "9999999999999999999";
  queued.push(shops, prerequisite, search([product("1111111111111111111", "other")], 2, "page-2"), search([product(id, SKU)], 2));
  const outcome = await run();
  assert.equal(outcome.results[0].action, "already_exists");
  assert.equal(outcome.results[0].remoteId, id);
  assert.equal(calls[3].url.searchParams.get("page_token"), "page-2");
});
test("TikTok blocks cyclic pagination instead of declaring no duplicate", async () => {
  queued.push(shops, prerequisite, search([product("1", "other")], 3, "again"), search([product("2", "other")], 3, "again"));
  blocked(await run()); assert.equal(calls.length, 4);
});
test("TikTok rejects numeric long product IDs and malformed SKU lists", async () => {
  queued.push(shops, prerequisite, search([product(9999999999999999999, SKU)]));
  blocked(await run());
});
test("TikTok does not accept absent explicit API success code", async () => {
  queued.push({ data: shops.data }); blocked(await run());
});

test("SHEIN validates exact store, permission and explicit repeated=false", async () => {
  queued.push(sheinIdentity, permission, repeated(false));
  assert.equal((await run("shein")).results[0].action, "create_candidate");
  assert.deepEqual(calls.map((call) => call.url.pathname), ["/open-api/openapi-business-backend/query-store-info", "/open-api/goods/product/check-publish-permission", "/open-api/goods/product/check-supplierSku-repeated"]);
  assert.ok(calls.every((call) => call.url.origin === "https://openapi.sheincorp.cn"));
});
test("SHEIN repeated=true never invokes a product write or speculative search", async () => {
  queued.push(sheinIdentity, permission, repeated(true));
  assert.equal((await run("shein")).results[0].action, "already_exists"); assert.equal(calls.length, 3);
});
for (const duplicate of [undefined, null, {}, { repeated: false, supplierSku: SKU }, [], [null],
  [{}], [{ repeated: "false", supplierSku: SKU }], [{ repeated: false }], [{ repeated: false, supplierSku: "other" }],
  [{ repeated: false, supplierSku: SKU }, { repeated: true, supplierSku: SKU }],
  [{ repeated: false, supplierSku: SKU }, { repeated: false, supplierSku: "other" }],
]) {
  test(`SHEIN blocks unknown duplicate state: ${JSON.stringify(duplicate)}`, async () => {
    queued.push(sheinIdentity, permission, { code: "0", info: duplicate }); blocked(await run("shein"));
  });
}
test("SHEIN missing identity and unrelated nested identity remain blocked", async () => {
  queued.push({ code: "0", info: { nested: sheinIdentity.info } }); blocked(await run("shein")); assert.equal(calls.length, 1);
});
for (const info of [
  { supplierId: SHEIN, storeStatus: "1" },
  { storeInfo: null, supplierId: SHEIN, storeStatus: "1" },
  { storeInfo: { supplierId: 123, storeStatus: 1 }, unrelated: { supplierId: SHEIN, storeStatus: "1" } },
  { storeInfo: { supplierId: SHEIN }, storeStatus: 1 },
  { storeInfo: { supplierId: SHEIN, storeStatus: 0 } },
]) {
  test(`SHEIN requires active exact identity at info.storeInfo: ${JSON.stringify(info)}`, async () => {
    queued.push({ code: "0", info }); blocked(await run("shein")); assert.equal(calls.length, 1);
  });
}
test("SHEIN rejects store identity in the wrong envelope", async () => {
  queued.push({ code: "0", data: sheinIdentity.info }); blocked(await run("shein")); assert.equal(calls.length, 1);
});
test("SHEIN missing permission never reaches SKU check", async () => {
  queued.push(sheinIdentity, { code: 0, info: {} }); blocked(await run("shein")); assert.equal(calls.length, 2);
});
test("SHEIN permission array cannot be mistaken for an object result", async () => {
  queued.push(sheinIdentity, { code: 0, info: [{ canPublishProduct: true }] }); blocked(await run("shein")); assert.equal(calls.length, 2);
});
test("SHEIN false permission blocks before duplicate lookup", async () => {
  queued.push(sheinIdentity, { code: 0, info: { canPublishProduct: false } }); blocked(await run("shein")); assert.equal(calls.length, 2);
});
test("unsupported stores are not falsely marked as connected", async () => {
  assert.deepEqual(await run("tiktok", "other"), { results: [], issues: [] }); assert.equal(calls.length, 0);
});
test("disabled known store is explicitly blocked", async () => {
  blocked(await run("tiktok", LOTUS, false)); assert.equal(calls.length, 0);
});
for (const [platform, variable, url] of [
  ["tiktok", "TIKTOK_API_BASE", "https://attacker.invalid"], ["tiktok", "TIKTOK_API_BASE", "https://user:pass@open-api.tiktokglobalshop.com"],
  ["shein", "SHEIN_API_BASE_URL", "http://openapi.sheincorp.cn"], ["shein", "SHEIN_API_BASE_URL", "https://openapi.sheincorp.cn/untrusted"],
]) {
  test(`rejects untrusted API origin/base before transmitting: ${url}`, async () => {
    process.env[variable] = url; blocked(await run(platform)); assert.equal(calls.length, 0);
  });
}
test("transport and upstream error messages cannot expose token content", async () => {
  queued.push(new Error("fixture-token fixture-secret https://api.invalid/?secret=leak"));
  const outcome = await run(); blocked(outcome);
  assert.doesNotMatch(JSON.stringify(outcome), /fixture-token|fixture-secret|secret=leak/);
});
test("credential _FILE works and a broken file never falls back to an env token", async () => {
  const directory = mkdtempSync(join(tmpdir(), "preflight-credentials-"));
  try {
    const tokenFile = join(directory, "token"); writeFileSync(tokenFile, "fixture-file-token\n", { mode: 0o600 });
    process.env.TIKTOK_LOTUS_ACCESS_TOKEN_FILE = tokenFile;
    queued.push(shops, prerequisite, search());
    assert.equal((await run()).results[0].action, "create_candidate");
    assert.equal(calls[0].options.headers["x-tts-access-token"], "fixture-file-token");
    process.env.TIKTOK_LOTUS_ACCESS_TOKEN_FILE = join(directory, "missing"); calls = [];
    blocked(await run()); assert.equal(calls.length, 0);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
