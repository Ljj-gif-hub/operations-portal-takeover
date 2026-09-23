import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);
const read = path => readFile(new URL(path, root), "utf8");
const [page, portalCss, advertising, advertisingCss, shipping, shippingCss, tax, taxCss] = await Promise.all([
  read("app/page.tsx"),
  read("app/portal.css"),
  read("advertising/index.html"),
  read("advertising/style.css"),
  read("shipping/index.html"),
  read("shipping/style.css"),
  read("tax/index.html"),
  read("tax/style.css"),
]);

const expectedNavigation = [
  ["01", "Agent &amp; Skill", "/?view=agents"],
  ["02", "内容罗盘", "/?view=content"],
  ["03", "自动上架连接", "/?view=listing"],
  ["04", "运营监控", "/?view=monitor"],
  ["05", "广告 TACOS 监控", "/advertising"],
  ["06", "包邮监控", "/shipping"],
  ["07", "税率监控", "/tax"],
];

const requiredIds = {
  advertising: ["error", "runStatus", "dayLabel", "alertCount", "rowCount", "scopeCount", "date", "store", "search", "mode", "export", "rows", "empty", "pageInfo", "prev", "next", "scopes"],
  shipping: ["status", "counts", "notice", "shop", "flag", "search", "refresh", "matched", "items", "mixed", "families", "events", "semantics"],
  tax: ["status", "counts", "shop", "refresh", "rows", "alerts", "semantics"],
};

for (const [name, html] of Object.entries({ advertising, shipping, tax })) {
  test(`${name} keeps the complete business DOM contract`, () => {
    for (const id of requiredIds[name]) assert.match(html, new RegExp(`id="${id}"`));
    assert.match(html, new RegExp(`src="/${name}/app\\.js"`));
  });

  test(`${name} uses the shared navigation and account placement`, () => {
    let cursor = -1;
    for (const [index, label, href] of expectedNavigation) {
      const next = html.indexOf(`href="${href}"`, cursor + 1);
      assert.ok(next > cursor, `${index} ${label} should appear in order`);
      cursor = next;
    }
    assert.match(html, /class="portalAccountLink" href="\/account"/);
    assert.match(html, /个人账号 \/ 用户管理/);
    assert.match(html, /class="portalMobileNav"/);
  });
}

test("main workspace navigation supports deep links and browser history", () => {
  assert.match(page, /new URLSearchParams\(window\.location\.search\)/);
  assert.match(page, /window\.addEventListener\("popstate",readView\)/);
  assert.match(page, /window\.history\.pushState/);
  assert.match(page, /aria-current=\{view===key\?"page":undefined\}/);
});

test("all monitoring pages share the same shell tokens and responsive behavior", () => {
  const requiredRules = [".portalSidebar", ".portalTopbar", ".portalMobileNav", ".moduleContent", ".moduleHero", ".cards", ".panel", ".filters", ".tableWrap", ".primaryAction"];
  for (const css of [advertisingCss, shippingCss, taxCss]) {
    for (const rule of requiredRules) assert.ok(css.includes(rule), `${rule} should exist`);
    assert.match(css, /@media\(max-width:960px\)/);
  }
  assert.match(portalCss, /\.portalNav a\.active i/);
  assert.match(portalCss, /\.portalMobileNav a\.active/);
});

test("all desktop sidebar items exactly match the main workspace sizing", () => {
  const sharedTokens = [
    ".portalNav{display:grid;gap:7px;margin-top:46px}",
    "gap:12px;width:100%;padding:12px 13px;border-radius:10px",
    ".portalNav strong{font-size:14px}",
    ".portalNav small{margin-top:4px;color:#687892;font-size:10px}",
    ".portalBrand>span{display:grid;width:40px;height:40px;place-items:center;border-radius:11px",
  ];
  for (const [name, css] of Object.entries({ advertising: advertisingCss, shipping: shippingCss, tax: taxCss })) {
    for (const token of sharedTokens) assert.ok(css.includes(token), `${name} should include ${token}`);
  }
  assert.match(portalCss, /\.portalNav\s*\{[\s\S]*?gap:\s*7px;[\s\S]*?margin-top:\s*46px;/);
  assert.match(portalCss, /padding:\s*12px 13px;[\s\S]*?border-radius:\s*10px;/);
});

test("all monitoring sidebars inherit the main workspace box metrics", () => {
  const sharedTokens = [
    'body{margin:0;background:var(--bg);color:var(--ink);font-family:Arial,"PingFang SC",sans-serif;font-size:16px;line-height:1.5}',
    ".portalStatus{display:flex;align-items:flex-start;gap:10px;margin-top:auto;padding:18px 8px 0",
  ];
  for (const [name, css] of Object.entries({ advertising: advertisingCss, shipping: shippingCss, tax: taxCss })) {
    for (const token of sharedTokens) assert.ok(css.includes(token), `${name} should include ${token}`);
    assert.doesNotMatch(css, /:root\{[^}]*font:14px/);
  }
});

test("monitoring navigation uses the workspace hover-only highlight behavior", () => {
  for (const [name, css] of Object.entries({ advertising: advertisingCss, shipping: shippingCss, tax: taxCss })) {
    assert.ok(css.includes(".portalNav a:hover{background:var(--active);color:#fff}"), `${name} should highlight only the hovered item`);
    assert.doesNotMatch(css, /\.portalNav a:hover,\.portalNav a\.active\{/);
    assert.ok(css.includes(".portalNav a.active i{color:#63d8c7}"), `${name} should retain only the active index marker`);
  }
  assert.match(portalCss, /\.portalNav a:hover\s*\{/);
  assert.doesNotMatch(portalCss, /\.portalNav a\.active\s*\{[\s\S]*?background:/);
});
