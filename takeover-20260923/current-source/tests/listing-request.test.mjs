import test, { beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { ListingRequestError, parseListingRequest, requireSameOrigin } from "../lib/listing/listing-request.ts";

const MB = 1024 * 1024;
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWZkAAAAASUVORK5CYII=", "base64");
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.from([12, 0, 0, 0]), Buffer.from("WEBPVP8 ")]);
const payload = () => ({ product: { companySku: "OFFLINE-COMPANY", title: "Fixture" }, configs: { tiktok: { selected: true, storeId: "7494550958964049423", listingSku: "OFFLINE-SKU" } }, assets: [] });
function multipart({ images = [{ name: "fixture.png", type: "image/png", bytes: PNG }], mutate = () => {}, confirmed = "yes", addFile } = {}) {
  const data = payload();
  data.assets = images.map((image, index) => ({ name: image.name, type: image.type, size: image.bytes.length, role: index ? "detail" : "main" }));
  mutate(data);
  const form = new FormData(); form.append("payload", JSON.stringify(data));
  for (const image of images) form.append("files", new File([image.bytes], image.name, { type: image.type }));
  if (addFile) form.append("files", addFile);
  if (confirmed !== undefined) form.append("confirmed", confirmed);
  return new Request("https://portal.test/api/listing/preflight", { method: "POST", body: form });
}
function jsonRequest(data = payload(), headers = {}) {
  return new Request("https://portal.test/api/listing/preflight", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(data) });
}
let previousOrigins;
beforeEach(() => { previousOrigins = process.env.OPS_LISTING_ALLOWED_ORIGINS; delete process.env.OPS_LISTING_ALLOWED_ORIGINS; });
afterEach(() => { if (previousOrigins === undefined) delete process.env.OPS_LISTING_ALLOWED_ORIGINS; else process.env.OPS_LISTING_ALLOWED_ORIGINS = previousOrigins; });

test("multipart hashes the real bytes in asset order and requires explicit confirmation", async () => {
  const images = [{ name: "first.png", type: "image/png", bytes: PNG }, { name: "second.jpg", type: "image/jpeg", bytes: JPEG }, { name: "third.webp", type: "image/webp", bytes: WEBP }];
  const result = await parseListingRequest(multipart({ images }), true);
  assert.deepEqual(result.assetHashes, images.map((image) => createHash("sha256").update(image.bytes).digest("hex")));
  assert.deepEqual(result.payload.assets.map((image) => image.name), images.map((image) => image.name));
  assert.equal(result.confirmed, true);
  for (const confirmed of ["", "true", "YES", "no"]) assert.equal((await parseListingRequest(multipart({ confirmed }), true)).confirmed, false);
});
for (const [label, change] of [
  ["name", (asset) => asset.name = "different.png"], ["size", (asset) => asset.size += 1], ["MIME", (asset) => asset.type = "image/jpeg"],
]) test(`multipart rejects uploaded ${label} differing from declared metadata`, async () => {
  await assert.rejects(parseListingRequest(multipart({ mutate: (data) => change(data.assets[0]) }), true), ListingRequestError);
});
for (const [label, bytes, type] of [
  ["empty", Buffer.alloc(0), "image/png"], ["oversize", Buffer.alloc(3 * MB + 1), "image/png"],
  ["HTML disguised as PNG", Buffer.from("<html>not an image</html>"), "image/png"],
  ["JPEG disguised as PNG", JPEG, "image/png"], ["truncated PNG magic", PNG.subarray(0, 7), "image/png"],
  ["RIFF without WEBP marker", Buffer.from("RIFF0000WAVE"), "image/webp"],
]) test(`multipart rejects ${label}`, async () => {
  await assert.rejects(parseListingRequest(multipart({ images: [{ name: "fixture.png", type, bytes }] }), true), ListingRequestError);
});
test("exact 3 MiB image limit is inclusive and hash still covers all bytes", async () => {
  const bytes = Buffer.alloc(3 * MB); PNG.copy(bytes);
  const result = await parseListingRequest(multipart({ images: [{ name: "large.png", type: "image/png", bytes }] }), true);
  assert.equal(result.assetHashes[0], createHash("sha256").update(bytes).digest("hex"));
});
test("missing, extra, more than ten or non-file multipart assets are rejected", async () => {
  await assert.rejects(parseListingRequest(multipart({ images: [] }), true), ListingRequestError);
  await assert.rejects(parseListingRequest(multipart({ addFile: new File([PNG], "extra.png", { type: "image/png" }) }), true), ListingRequestError);
  await assert.rejects(parseListingRequest(multipart({ images: Array.from({ length: 11 }, (_, index) => ({ name: `${index}.png`, type: "image/png", bytes: PNG })) }), true), ListingRequestError);
  await assert.rejects(parseListingRequest(multipart({ addFile: "not a file", mutate: (data) => data.assets.push({ ...data.assets[0] }) }), true), ListingRequestError);
});
test("JSON is preview-only and never supplies actual image hashes or confirmation", async () => {
  const result = await parseListingRequest(jsonRequest({ ...payload(), confirmed: true, assetHashes: ["forged"] }));
  assert.deepEqual(result.assetHashes, []); assert.equal(result.confirmed, false);
  await assert.rejects(parseListingRequest(jsonRequest(), true), ListingRequestError);
});
test("malformed JSON and missing product/configs are rejected", async () => {
  for (const data of [null, [], {}, { product: {} }, { configs: {} }]) await assert.rejects(parseListingRequest(jsonRequest(data)), ListingRequestError);
  const request = new Request("https://portal.test/", { method: "POST", headers: { "content-type": "application/json" }, body: "{" });
  await assert.rejects(parseListingRequest(request));
});
test("declared and actual request sizes are bounded without trusting Content-Length", async () => {
  for (const length of [String(32 * MB + 1), "-1", "invalid"]) await assert.rejects(parseListingRequest(jsonRequest(payload(), { "content-length": length })), ListingRequestError);
  await assert.rejects(parseListingRequest(jsonRequest({ ...payload(), padding: "x".repeat(100_000) })), ListingRequestError);
  let canceled = false;
  const body = new ReadableStream({ pull(controller) { controller.enqueue(new Uint8Array(2 * MB)); }, cancel() { canceled = true; } });
  const request = new Request("https://portal.test/", { method: "POST", headers: { "content-type": "application/json", "content-length": "1" }, body, duplex: "half" });
  await assert.rejects(parseListingRequest(request), ListingRequestError); assert.equal(canceled, true);
});

function originRequest(origin = "https://portal.test", host = "portal.test", extra = {}, url = "https://portal.test/api/listing/publish") {
  return new Request(url, { method: "POST", headers: { ...(origin === undefined ? {} : { origin }), ...(host === undefined ? {} : { host }), ...extra } });
}
test("same-origin submission is accepted, cross-site and spoofed Forwarded headers are rejected", () => {
  assert.doesNotThrow(() => requireSameOrigin(originRequest()));
  for (const origin of ["https://attacker.invalid", "null", "invalid", "https://user:pass@portal.test"]) assert.throws(() => requireSameOrigin(originRequest(origin)), ListingRequestError);
  assert.throws(() => requireSameOrigin(originRequest("https://attacker.invalid", "portal.test", { "x-forwarded-host": "attacker.invalid", "x-forwarded-proto": "https" })), ListingRequestError);
  for (const site of ["cross-site", "same-site", "none"]) assert.throws(() => requireSameOrigin(originRequest("https://portal.test", "portal.test", { "sec-fetch-site": site })), ListingRequestError);
  assert.doesNotThrow(() => requireSameOrigin(originRequest("https://portal.test", "portal.test", { "sec-fetch-site": "same-origin" })));
});
test("same host with a different scheme is still cross-origin without an explicit proxy origin", () => {
  assert.throws(() => requireSameOrigin(originRequest("http://portal.test")), ListingRequestError);
});
test("Origin header must contain only a canonical origin, never path/query/fragment", () => {
  for (const origin of ["https://portal.test/path", "https://portal.test?query=1", "https://portal.test#fragment"]) {
    assert.throws(() => requireSameOrigin(originRequest(origin)), ListingRequestError);
  }
});
test("Nginx stripped-port adaptation requires the exact explicit origin allowlist", () => {
  const request = () => originRequest("http://192.168.0.2:8080", "192.168.0.2", {}, "http://192.168.0.2/api/listing/publish");
  assert.throws(() => requireSameOrigin(request()), ListingRequestError);
  process.env.OPS_LISTING_ALLOWED_ORIGINS = "http://192.168.0.2:8080";
  assert.doesNotThrow(() => requireSameOrigin(request()));
  assert.throws(() => requireSameOrigin(originRequest("http://192.168.0.2:8081", "192.168.0.2")), ListingRequestError);
  assert.throws(() => requireSameOrigin(originRequest("http://192.168.0.2:8080", "attacker.invalid")), ListingRequestError);
  process.env.OPS_LISTING_ALLOWED_ORIGINS = "http://192.168.0.2:8081";
  assert.throws(() => requireSameOrigin(request()), ListingRequestError);
});

// Native Node strips types but does not resolve Vite @ aliases. Transpile only
// the unchanged route and inject its imports, so API branches are tested offline.
function preflightRoute({ localIssues = [], channelChecks = [], ready = false } = {}) {
  let remoteCalls = 0;
  const source = readFileSync(new URL("../app/api/listing/preflight/route.ts", import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  const dependencies = {
    "@/lib/listing/listing-request": { parseListingRequest },
    "@/lib/listing/validation": { validateListing: () => localIssues },
    "@/lib/listing/registry": { getConnections: () => [] },
    "@/lib/listing/platform-preflight": { runChannelPreflights: async () => { remoteCalls++; return { results: channelChecks, issues: [] }; } },
    "@/lib/listing/publication-readiness": { publicationReadiness: async (_payload, hashes) => ({ ready: ready && hashes.length > 0 }) },
  };
  const module = { exports: {} };
  runInNewContext(code, { module, exports: module.exports, Response, Date, require: (id) => { assert.ok(Object.hasOwn(dependencies, id), `Unexpected import ${id}`); return dependencies[id]; } });
  return { POST: module.exports.POST, remoteCalls: () => remoteCalls };
}
test("preflight route supports mocked imports under Node 24 and does not call remote on local blockers", async () => {
  const route = preflightRoute({ localIssues: [{ severity: "BLOCKING", message: "Fixture invalid" }] });
  const response = await route.POST(jsonRequest()); const data = await response.json();
  assert.equal(response.status, 200); assert.equal(data.ok, false); assert.equal(data.publishEnabled, false); assert.equal(route.remoteCalls(), 0);
});
test("preflight API rejects malformed requests with a generic 400 and no remote calls", async () => {
  const route = preflightRoute(); const response = await route.POST(jsonRequest(null));
  assert.equal(response.status, 400); assert.equal(route.remoteCalls(), 0);
  assert.doesNotMatch(JSON.stringify(await response.json()), /stack|TypeError|SyntaxError/);
});
test("preflight cannot enable publishing on duplicates or incomplete channel checks", async () => {
  for (const channelChecks of [[], [{ action: "already_exists", status: "info" }]]) {
    const route = preflightRoute({ ready: true, channelChecks });
    const data = await (await route.POST(multipart())).json(); assert.equal(data.publishEnabled, false);
  }
  const route = preflightRoute({ ready: true, channelChecks: [{ action: "create_candidate", status: "passed" }] });
  assert.equal((await (await route.POST(multipart())).json()).publishEnabled, true);
});
