import assert from "node:assert/strict";
import test from "node:test";

async function fetchWorker(path, init = {}) {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}-${Math.random()}`);
  const { default: worker } = await import(workerUrl.href);
  return worker.fetch(
    new Request(`http://localhost${path}`, init),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );
}

test("server-renders the unified operations portal", async () => {
  const response = await fetchWorker("/", { headers: { accept: "text/html" } });
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /<title>项目运营中心<\/title>/);
  assert.match(html, /Agent &amp; Skill 管理/);
  assert.match(html, /内容罗盘/);
  assert.match(html, /自动上架连接/);
});

test("server-renders the multi-channel listing workspace", async () => {
  const response = await fetchWorker("/listing", { headers: { accept: "text/html" } });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);
  const html = await response.text();
  assert.match(html, /<title>多平台聚合上架 \| Listing Studio<\/title>/);
  assert.match(html, /从领星读取/);
  assert.match(html, /TikTok Shop/);
  assert.match(html, /SHEIN/);
  assert.match(html, /Walmart/);
  assert.match(html, /美客多跨境/);
  assert.match(html, /美客多本土/);
});

test("reports real connection capability without inventing publish access", async () => {
  const response = await fetchWorker("/api/listing/connections");
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.connections.length, 5);
  assert.equal(payload.source.status, "cache_only");
  assert.equal(payload.connections.find((item) => item.id === "walmart").status, "read_only");
  assert.equal(payload.connections.find((item) => item.id === "meli_global").status, "not_authorized");
  assert.equal(
    payload.connections.flatMap((item) => item.stores).some((store) => store.publishEnabled),
    false,
  );
});

test("loads a verified product cache and explains its freshness", async () => {
  const response = await fetchWorker("/api/listing/lookup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ companySku: "ho-ssh-12" }),
  });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.product.companySku, "HO-SSH-12");
  assert.equal(payload.product.productName, "首饰包");
  assert.equal(payload.product.source, "workspace-cache");
  assert.equal(payload.product.packageWeightG, 100);
  assert.match(payload.product.warnings.join(" "), /不是领星实时查询结果/);
});

test("preflight blocks incomplete or disconnected publication", async () => {
  const lookup = await fetchWorker("/api/listing/lookup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ companySku: "HO-SSH-12" }),
  });
  const { product } = await lookup.json();
  const response = await fetchWorker("/api/listing/preflight", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      product,
      assets: [],
      configs: {
        tiktok: {
          selected: true,
          storeId: "7494550958964049423",
          listingSku: "ZZ0317xi",
          price: "29",
          currency: "USD",
          inventory: "100",
        },
      },
    }),
  });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.ok, false);
  assert.ok(payload.issues.some((item) => item.severity === "BLOCKING" && /至少上传/.test(item.message)));
  assert.ok(payload.issues.some((item) => item.severity === "BLOCKING" && /统一发布适配器/.test(item.message)));
  assert.ok(payload.issues.some((item) => item.severity === "WARNING" && /库存快照/.test(item.message)));
});
