import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const require = createRequire(import.meta.url);
const React = require("react");
const source = readFileSync(new URL("../app/listing/page.tsx", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
}).outputText;

const connections = [
  { id: "tiktok", name: "TikTok Shop", label: "TK", status: "ready", statusLabel: "直接上架", stores: [
    { id: "offline-lotus", name: "Offline Lotus", region: "美国", publishEnabled: true, preflightEnabled: true },
  ] },
  { id: "walmart", name: "Walmart", label: "W", status: "read_only", statusLabel: "未接入", stores: [
    { id: "offline-walmart", name: "Offline Walmart", region: "美国", publishEnabled: false },
  ] },
];
const product = (sku) => ({
  companySku: sku, productName: `Offline ${sku}`, source: "lingxing", sourceLabel: "Offline fixture",
  fetchedAt: "2026-09-14T00:00:00Z", msku: `LIST-${sku}`, title: `Title ${sku}`, description: `Description ${sku}`,
  packageLengthCm: 30, packageWidthCm: 20, packageHeightCm: 10, packageWeightG: 300, inventory: [],
});
const response = (body, ok = true) => ({ ok, json: async () => body });
const file = (name) => ({ name, lastModified: 1, type: "image/jpeg", size: 1234 });
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
};

// Exercise the unchanged client component and its real handlers. Only React's
// hook scheduler, object URLs, FormData and network I/O are replaced; no browser
// session, platform credentials or live endpoints are used by these tests.
function workspace({ lookup, publish } = {}) {
  const slots = [];
  let cursor = 0;
  let tree;
  let pendingEffects = [];
  let urlCounter = 0;
  const revoked = [];
  const requests = [];
  const hooks = {
    ...React,
    useState(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === "function" ? initial() : initial;
      return [slots[index], (value) => { slots[index] = typeof value === "function" ? value(slots[index]) : value; }];
    },
    useRef(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = { current: initial };
      return slots[index];
    },
    useEffect(effect, dependencies) {
      const index = cursor++;
      const previous = slots[index];
      if (!previous || !dependencies || dependencies.some((value, i) => !Object.is(value, previous.dependencies?.[i]))) {
        slots[index] = { dependencies, cleanup: previous?.cleanup };
        pendingEffects.push(() => {
          slots[index].cleanup?.();
          slots[index].cleanup = effect();
        });
      }
    },
    useMemo(compute) { cursor++; return compute(); },
  };
  class CapturedFormData {
    values = new Map();
    set(name, value) { this.values.set(name, [value]); }
    append(name, value) { this.values.set(name, [...(this.values.get(name) || []), value]); }
    get(name) { return this.values.get(name)?.[0]; }
    getAll(name) { return this.values.get(name) || []; }
  }
  const module = { exports: {} };
  runInNewContext(compiled, {
    module, exports: module.exports,
    require: (id) => {
      if (id === "react") return hooks;
      if (id === "next/link") return { __esModule: true, default: ({ children, ...props }) => React.createElement("a", props, children) };
      if (id === "./listing.module.css") return { __esModule: true, default: new Proxy({}, { get: (_, name) => name }) };
      return require(id);
    },
    URL: { createObjectURL: () => `blob:offline-${++urlCounter}`, revokeObjectURL: (url) => revoked.push(url) },
    FormData: CapturedFormData,
    fetch: async (url, options) => {
      requests.push({ url, options });
      if (url === "/api/listing/connections") return response({ connections });
      if (url === "/api/listing/lookup") {
        const sku = JSON.parse(options.body).companySku;
        return lookup ? lookup(sku) : response({ product: product(sku) });
      }
      if (url === "/api/listing/publish") return publish ? publish(options.body) : response({
        results: [{ platform: "TikTok Shop", store: "Offline Lotus", status: "published", message: "Offline submission accepted" }],
      });
      throw new Error(`Unexpected network request: ${url}`);
    },
  });
  const flatten = (node, list = []) => {
    if (Array.isArray(node)) node.forEach((child) => flatten(child, list));
    else if (node && typeof node === "object" && node.props) { list.push(node); flatten(node.props.children, list); }
    return list;
  };
  const text = (node) => node == null ? "" : Array.isArray(node) ? node.map(text).join("") : typeof node === "object" ? text(node.props?.children) : String(node);
  const render = () => {
    cursor = 0;
    tree = module.exports.ListingWorkspace({ embedded: true });
    const effects = pendingEffects;
    pendingEffects = [];
    effects.forEach((effect) => effect());
    return tree;
  };
  const nodes = () => flatten(tree);
  const find = (predicate) => {
    const node = nodes().find(predicate);
    assert.ok(node, "Expected UI element must exist");
    return node;
  };
  const skuInput = () => find((node) => node.props["aria-label"] === "公司 SKU");
  const publication = () => find((node) => node.type === "button" && node.props.className === "publishButton");
  render();
  return {
    requests, revoked, render, nodes, find, skuInput, publication,
    text: () => text(tree),
    async ready() { await new Promise((resolve) => setImmediate(resolve)); render(); },
    setSku(sku) { skuInput().props.onChange({ target: { value: sku } }); render(); },
    async load(sku) {
      this.setSku(sku);
      const pending = skuInput().props.onKeyDown({ key: "Enter" });
      render();
      await pending;
      render();
    },
    chooseTikTok() { find((node) => node.props["aria-label"]?.startsWith("TikTok Shop：")).props.onClick(); render(); },
    upload(name) {
      find((node) => node.type === "input" && node.props.type === "file").props.onChange({ target: { files: [file(name)], value: name } });
      render();
    },
    images() { return nodes().filter((node) => node.type === "img"); },
  };
}

test("one submission action replaces manual preflight and unavailable channels remain disabled", async () => {
  const ui = workspace();
  await ui.ready();
  await ui.load("SKU-A");
  assert.equal(ui.nodes().filter((node) => node.type === "button" && node.props.className === "publishButton").length, 1);
  assert.doesNotMatch(ui.text(), /开始预检|正式发布资格|全部所选店铺通过审核后才能提交/);
  assert.equal(ui.find((node) => node.props["aria-label"]?.startsWith("Walmart：")).props.disabled, true);
  ui.chooseTikTok();
  ui.upload("product-a.jpg");
  await ui.publication().props.onClick();
  ui.render();
  assert.deepEqual(ui.requests.map(({ url }) => url), ["/api/listing/connections", "/api/listing/lookup", "/api/listing/publish"]);
  const form = ui.requests.at(-1).options.body;
  assert.equal(form.get("confirmed"), "yes");
  assert.equal(JSON.parse(form.get("payload")).product.companySku, "SKU-A");
  assert.equal(form.getAll("files")[0].name, "product-a.jpg");
  assert.match(ui.text(), /Offline submission accepted/);
});

test("changing company SKU clears old product images, but refreshing the same product preserves them", async () => {
  const ui = workspace();
  await ui.ready();
  await ui.load("SKU-A");
  ui.upload("product-a.jpg");
  const originalUrl = ui.images()[0].props.src;
  await ui.load("SKU-A");
  assert.equal(ui.images().length, 1);
  assert.equal(ui.revoked.length, 0);
  await ui.load("SKU-B");
  assert.equal(ui.images().length, 0);
  assert.ok(ui.revoked.includes(originalUrl));
  assert.match(ui.text(), /Offline SKU-B/);
});

test("a changed or failed-to-load SKU cannot publish the previously loaded product", async () => {
  const ui = workspace({ lookup: (sku) => sku === "SKU-B" ? response({ message: "Offline SKU not found" }, false) : response({ product: product(sku) }) });
  await ui.ready();
  await ui.load("SKU-A");
  ui.chooseTikTok();
  ui.upload("product-a.jpg");
  ui.setSku("SKU-B");
  assert.equal(ui.publication().props.disabled, true);
  await ui.publication().props.onClick();
  assert.equal(ui.requests.filter(({ url }) => url === "/api/listing/publish").length, 0);
  await ui.load("SKU-B");
  assert.match(ui.text(), /Offline SKU not found/);
  assert.equal(ui.publication().props.disabled, true);
  await ui.publication().props.onClick();
  assert.equal(ui.requests.filter(({ url }) => url === "/api/listing/publish").length, 0);
});

test("concurrent Enter lookups are coalesced and editing remains locked until lookup completion", async () => {
  const gate = deferred();
  const ui = workspace({ lookup: () => gate.promise });
  await ui.ready();
  ui.setSku("SKU-A");
  const onEnter = ui.skuInput().props.onKeyDown;
  const first = onEnter({ key: "Enter" });
  const duplicate = onEnter({ key: "Enter" });
  ui.render();
  assert.equal(ui.requests.filter(({ url }) => url === "/api/listing/lookup").length, 1);
  assert.equal(ui.skuInput().props.disabled, true);
  gate.resolve(response({ product: product("SKU-A") }));
  await Promise.all([first, duplicate]);
  ui.render();
  assert.equal(ui.skuInput().props.disabled, false);
  assert.match(ui.text(), /Offline SKU-A/);
});

test("double submission and drag/edit attempts during an in-flight publication cannot alter its product or images", async () => {
  const gate = deferred();
  const ui = workspace({ publish: () => gate.promise });
  await ui.ready();
  await ui.load("SKU-A");
  ui.chooseTikTok();
  ui.upload("product-a.jpg");
  const publish = ui.publication().props.onClick;
  const first = publish();
  const duplicate = publish();
  ui.render();
  assert.equal(ui.requests.filter(({ url }) => url === "/api/listing/publish").length, 1);
  assert.equal(ui.find((node) => node.type === "fieldset").props.disabled, true);
  assert.equal(ui.skuInput().props.disabled, true);
  ui.find((node) => typeof node.props.onDrop === "function").props.onDrop({ preventDefault() {}, dataTransfer: { files: [file("wrong-product.jpg")] } });
  ui.find((node) => node.type === "textarea").props.onChange({ target: { value: "Changed while submitting" } });
  ui.find((node) => node.props["aria-label"] === "删除").props.onClick();
  ui.render();
  assert.equal(ui.images().length, 1);
  assert.equal(ui.images()[0].props.alt, "product-a.jpg");
  assert.equal(ui.find((node) => node.type === "textarea").props.value, "Description SKU-A");
  const form = ui.requests.find(({ url }) => url === "/api/listing/publish").options.body;
  assert.equal(JSON.parse(form.get("payload")).product.companySku, "SKU-A");
  assert.deepEqual(form.getAll("files").map(({ name }) => name), ["product-a.jpg"]);
  gate.resolve(response({ results: [{ platform: "TikTok Shop", store: "Offline Lotus", status: "published", message: "Offline submission accepted" }] }));
  await Promise.all([first, duplicate]);
  ui.render();
  assert.equal(ui.skuInput().props.disabled, false);
});

test("editing loaded product details or the queried SKU removes results belonging to the old draft", async () => {
  const ui = workspace();
  await ui.ready();
  await ui.load("SKU-A");
  ui.chooseTikTok();
  await ui.publication().props.onClick();
  ui.render();
  assert.match(ui.text(), /Offline submission accepted/);
  ui.find((node) => node.type === "textarea").props.onChange({ target: { value: "Updated description" } });
  ui.render();
  assert.doesNotMatch(ui.text(), /Offline submission accepted/);
  await ui.publication().props.onClick();
  ui.render();
  assert.match(ui.text(), /Offline submission accepted/);
  ui.setSku("SKU-B");
  assert.doesNotMatch(ui.text(), /Offline submission accepted/);
});
