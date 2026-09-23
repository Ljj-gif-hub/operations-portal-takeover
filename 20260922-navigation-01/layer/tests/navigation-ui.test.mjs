import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const page = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8");
const css = await readFile(new URL("../app/portal.css", import.meta.url), "utf8");

test("monitor links continue the sidebar sequence", () => {
  const orderedLabels = [
    'index: "04", name: "运营监控"',
    'index: "05", name: "广告 TACOS 监控"',
    'index: "06", name: "包邮监控"',
    'index: "07", name: "税率监控"',
  ];

  let cursor = -1;
  for (const label of orderedLabels) {
    const next = page.indexOf(label);
    assert.ok(next > cursor, `${label} should appear in sequence`);
    cursor = next;
  }
});

test("topbar keeps only the account and user-management entry", () => {
  const topbar = page.match(/<header className="portalTopbar">([\s\S]*?)<\/header>/)?.[1] ?? "";
  assert.match(topbar, /className="portalAccountLink"/);
  assert.match(topbar, /href="\/account"/);
  assert.match(topbar, /aria-hidden="true">⚙/);
  assert.match(topbar, /个人账号 \/ 用户管理/);
  assert.doesNotMatch(topbar, /advertising|shipping|tax/);
});

test("desktop and mobile navigation style links consistently", () => {
  assert.match(css, /\.portalNav a/);
  assert.match(css, /\.portalMobileNav a/);
  assert.match(css, /\.portalAccountLink/);
  assert.match(css, /overflow-x: auto/);
});
