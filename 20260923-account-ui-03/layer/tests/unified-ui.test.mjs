import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);
const read = path => readFile(new URL(path, root), "utf8");
const [page, layout, shell, portalCss, monitoringCss, advertising, shipping, tax] = await Promise.all([
  read("app/page.tsx"),
  read("app/layout.tsx"),
  read("app/portal-shell.tsx"),
  read("app/portal.css"),
  read("app/monitoring.css"),
  read("app/advertising/page.tsx"),
  read("app/shipping/page.tsx"),
  read("app/tax/page.tsx"),
]);

const expectedNavigation = [
  ["01", "Agent & Skill", "/?view=agents"],
  ["02", "内容罗盘", "/?view=content"],
  ["03", "自动上架连接", "/?view=listing"],
  ["04", "运营监控", "/?view=monitor"],
  ["05", "广告 TACOS 监控", "/advertising"],
  ["06", "包邮监控", "/shipping"],
  ["07", "税率监控", "/tax"],
];

test("all seven views use one shared React portal shell", () => {
  for (const [index, label, href] of expectedNavigation) {
    assert.ok(shell.includes(`index: "${index}"`));
    assert.ok(shell.includes(`name: "${label}"`));
    assert.ok(shell.includes(`href: "${href}"`));
  }
  assert.doesNotMatch(shell, /next\/link/);
  assert.match(shell, /window\.location\.assign\(item\.href\)/);
  assert.match(shell, /className="portalSidebar"/);
  assert.match(shell, /className="portalTopbar"/);
  assert.match(shell, /mobile \? "portalMobileNav" : "portalNav"/);
  assert.match(shell, /<a key=\{item\.key\}/);
  assert.match(shell, /className="portalAccountAvatar"/);
  assert.match(shell, /className="portalAccountCopy"/);
  assert.match(shell, /className="portalUsersLink" href="\/users"/);
  assert.match(shell, /payload\.user\.role === "admin" && !payload\.user\.mustChange/);
  assert.match(page, /<PortalShell active=\{view\}/);
  assert.match(advertising, /<PortalShell active="advertising"/);
  assert.match(shipping, /<PortalShell active="shipping"/);
  assert.match(tax, /<PortalShell active="tax"/);
});

test("main workspace keeps deep links and browser history", () => {
  assert.match(page, /new URLSearchParams\(window\.location\.search\)/);
  assert.match(page, /window\.addEventListener\("popstate",readView\)/);
  assert.match(page, /window\.history\.pushState/);
  assert.match(page, /onWorkspaceNavigate=\{openView\}/);
});

test("global layout loads the shared shell and monitoring styles", () => {
  assert.match(layout, /import "\.\/portal\.css"/);
  assert.match(layout, /import "\.\/monitoring\.css"/);
  assert.match(layout, /import "\.\/interactions\.css"/);
  assert.doesNotMatch(page, /import "\.\/interactions\.css"/);
  assert.match(portalCss, /\.portalNav a\.active i/);
  assert.match(portalCss, /\.portalMobileNav a\.active/);
  for (const selector of [".monitoringModule", ".advertisingModule", ".shippingModule", ".taxModule", ".cards", ".panel", ".filters", ".tableWrap", ".primaryAction"]) {
    assert.ok(monitoringCss.includes(selector), `${selector} should exist`);
  }
  assert.match(monitoringCss, /\.monitoringModule \.twoColumn > \*\s*\{\s*min-width: 0;/);
});

test("monitoring routes retain every business operation", () => {
  for (const path of ["/api/advertising/index", "/api/advertising/day", "/api/advertising/status"]) assert.ok(advertising.includes(path));
  assert.match(advertising, /new Blob/);
  assert.match(advertising, /TACOS-\$\{snapshot\.business_date\}\.csv/);
  assert.match(advertising, /filtered\.slice\(page \* 50/);
  assert.match(advertising, /window\.history\.replaceState/);

  assert.match(shipping, /fetch\("\/api\/shipping\/status"/);
  assert.match(shipping, /classification === flag/);
  assert.match(shipping, /mercadolibre\\\.com\\\.mx/);
  assert.match(shipping, /void load\(\)/);

  assert.match(tax, /fetch\("\/api\/tax\/status"/);
  assert.match(tax, /next\.scopes/);
  assert.match(tax, /visibleAlerts/);
  assert.match(tax, /void load\(\)/);
});

test("shipping tables expose every field without horizontal scrolling", () => {
  assert.match(shipping, /shippingListingTable/);
  assert.match(shipping, /shippingEventsTable/);
  for (const label of ["店铺", "商品 ID", "标题", "包邮状态", "读取时间（中国）", "店铺 \/ 商品", "变化", "发现时间（中国）", "通知状态"]) {
    assert.ok(shipping.includes(`data-label="${label}"`), `${label} should be available to the responsive layout`);
  }
  assert.match(monitoringCss, /\.shippingModule \.shippingDataTable\s*\{[\s\S]*?overflow-x: hidden;/);
  assert.match(monitoringCss, /\.shippingModule \.shippingDataTable table\s*\{[\s\S]*?min-width: 0;[\s\S]*?table-layout: fixed;[\s\S]*?white-space: normal;/);
  assert.match(monitoringCss, /\.shippingModule \.shippingDataTable td::before\s*\{[\s\S]*?content: attr\(data-label\);/);
});

test("shared shell preserves hover-only desktop highlighting", () => {
  assert.match(portalCss, /\.portalNav a:hover\s*\{/);
  assert.doesNotMatch(portalCss, /\.portalNav a\.active\s*\{[\s\S]*?background:/);
});

test("content compass drives both charts from real data with bounded motion", () => {
  assert.match(page, /const peakViews=/);
  assert.match(page, /const donutRows:DonutRow\[\]=/);
  assert.match(page, /<DonutSweep rows=\{donutRows\} total=\{donutTotal\}/);
  assert.match(page, /prefers-reduced-motion: reduce/);
  assert.doesNotMatch(page, /conic-gradient\(#355fe2 0 80\.8%/);
  assert.match(portalCss, /\.portalNav a\.active span strong\s*\{[\s\S]*?color: #ffffff;/);
  assert.match(portalCss, /\.portalNav a\.active::before\s*\{/);
  assert.match(portalCss, /font: 700 12px\/1 var\(--font-geist-mono\)/);
  assert.match(portalCss, /@media \(prefers-reduced-motion: reduce\)/);
});

test("workspace view switches cross-fade inside the motion budget", () => {
  assert.match(page, /const \[leaving,setLeaving\]=useState<WorkspaceView\|null>\(null\)/);
  assert.match(page, /key=\{view\}/);
  assert.match(page, /portalViewLeaving/);
  assert.match(page, /window\.setTimeout\(\(\)=>setLeaving\(null\),260\)/);
  assert.match(page, /aria-hidden="true"/);
  assert.match(portalCss, /@keyframes viewEnter\s*\{/);
  assert.match(portalCss, /@keyframes viewLeave\s*\{/);
  assert.match(portalCss, /\.portalView\s*\{[\s\S]*?animation: viewEnter 220ms/);
  assert.match(portalCss, /\.portalViewLeaving\s*\{[\s\S]*?position: absolute;/);
  assert.match(portalCss, /@keyframes titleIn\s*\{/);
  assert.match(portalCss, /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.portalViewLeaving\s*\{\s*display: none;/);
  // 离开动画必须只作用于 .portalMain：给 .portalShell 加 transform 会把 fixed 侧边栏降级成 absolute
  assert.match(portalCss, /\.portalLeaving \.portalMain\s*\{[\s\S]*?transform: translateY\(-6px\);/);
  assert.doesNotMatch(portalCss, /\.portalLeaving \.portalShell/);
  assert.doesNotMatch(portalCss, /portalEnter/);
});

test("left sidebar stays completely static while views and routes switch", () => {
  // 外壳不参与任何进/离场动画
  assert.doesNotMatch(portalCss, /@keyframes portalFade/);
  assert.doesNotMatch(portalCss, /@keyframes navBarIn/);
  assert.doesNotMatch(portalCss, /\.portalShell\s*\{[^}]*animation/);
  assert.doesNotMatch(portalCss, /\.portalShell\s*\{[^}]*transition/);
  // 选中态竖条保留，但不得带动画
  assert.match(portalCss, /\.portalNav a\.active::before\s*\{/);
  assert.doesNotMatch(portalCss, /\.portalNav a\.active::before\s*\{[^}]*animation/);
  assert.doesNotMatch(portalCss, /\.portalNav a\.active::before\s*\{[^}]*transform-origin/);
  // reduced-motion 块里也没有外壳动画，且位移仍在 .portalMain 上被归零
  assert.match(portalCss, /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.portalLeaving \.portalMain\s*\{[\s\S]*?transform: none;/);
});

test("content compass bounces the ring and the number instead of easing in", () => {
  assert.match(page, /const easeOutBack = \(k: number, s: number\)/);
  assert.match(page, /const donutPop = \(k: number\) => Math\.sin\(Math\.PI \* 1\.6 \* k\)/);
  assert.match(page, /const DONUT_SETTLE = 0\.75;/);
  assert.match(page, /setShown\(Math\.round\(value \* easeOutBack\(k, 1\.6\)\)\)/);
  assert.ok(page.includes("element.style.transform = `scale("));
  assert.ok(page.includes("1 - DONUT_RETREAT * Math.sin(Math.PI * ((k - DONUT_SETTLE) / (1 - DONUT_SETTLE)))"));
  assert.doesNotMatch(page, /Math\.pow\(k, 2\.4\)/);
});
