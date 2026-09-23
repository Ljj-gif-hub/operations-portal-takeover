import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);
const read = path => readFile(new URL(path, root), "utf8");
const [server, advertisingHandler] = await Promise.all([
  read("auth/server.mjs"),
  read("auth/advertising-handler.mjs"),
]);

test("gateway keeps monitoring APIs but proxies React page routes", () => {
  assert.match(advertisingHandler, /if\(!p\.startsWith\('\/api\/advertising\/'\)\)return false/);
  assert.doesNotMatch(advertisingHandler, /index\.html|advertising\/style\.css|advertising\/app\.js/);
  assert.match(server, /if\(path==='\/api\/shipping\/status'\)/);
  assert.match(server, /if\(path==='\/api\/tax\/status'\)/);
  assert.doesNotMatch(server, /path==='\/shipping'\|\|path\.startsWith\('\/shipping\/'\)/);
  assert.doesNotMatch(server, /path==='\/tax'\|\|path\.startsWith\('\/tax\/'\)/);
});

test("monitoring APIs remain read-only and use the same data files", () => {
  assert.match(advertisingHandler, /req\.method!=='GET'/);
  assert.match(advertisingHandler, /index\.json/);
  assert.match(advertisingHandler, /status\.json/);
  assert.match(advertisingHandler, /days\/['"]?\+date/);
  assert.match(server, /shippingDataDir\+'\/latest\.json'/);
  assert.match(server, /taxDataDir\+'\/latest\.json'/);
  assert.match(server, /包邮监控仅允许读取/);
  assert.match(server, /税率监控仅允许读取/);
});
