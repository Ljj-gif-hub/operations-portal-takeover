"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { PortalShell } from "../portal-shell";

type ShippingItem = { shopName: string; itemId: string; title: string; classification: string; freeShipping: boolean | null; readAt: string; permalink?: string };
type ShippingEvent = { type: string; shopName: string; itemId: string; from: boolean | null; to: boolean | null; detectedAt: string; delivery: string; severity?: string };
type MixedFamily = { shopName: string; items: Array<{ itemId: string; freeShipping: boolean | null }> };
type ShippingData = {
  updatedAt: string;
  run: { state: string; scopes: Array<{ name: string }> };
  counts: { active: number; free: number; paid: number; unknown: number; mixedFamilies: number; variantMixedCandidates: number; familyIdMissing: number };
  schedule: { times: string[]; enabled: boolean };
  notification: { configured: boolean; pending: number; uncertain: number };
  items: ShippingItem[];
  mixedFamilies: MixedFamily[];
  events: ShippingEvent[];
  semantics: string;
};

const formatDate = (value?: string) => value ? new Date(value).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false }) : "—";
const shippingFlag = (value: boolean | null) => value === true ? "包邮" : value === false ? "不包邮" : "未知";

export default function ShippingPage() {
  const [data, setData] = useState<ShippingData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [shop, setShop] = useState("");
  const [flag, setFlag] = useState("");
  const [search, setSearch] = useState("");

  const load = useCallback(async () => {
    setError("");
    setLoading(true);
    try {
      const response = await fetch("/api/shipping/status", { cache: "no-store" });
      if (response.status === 401) {
        window.location.assign("/login");
        return;
      }
      if (!response.ok) throw new Error("数据暂不可用，请联系管理员");
      const next = await response.json() as ShippingData;
      setData(next);
      setShop(current => current && next.run.scopes.some(scope => scope.name === current) ? current : "");
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "数据暂不可用，请联系管理员");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const visibleItems = useMemo(() => data?.items.filter(item => (!shop || item.shopName === shop) && (!flag || item.classification === flag) && `${item.itemId} ${item.title}`.toLowerCase().includes(search.toLowerCase())) || [], [data, flag, search, shop]);
  const stale = data ? Date.now() - Date.parse(data.updatedAt) > 6.5 * 3600000 : false;
  const deliveryNames: Record<string, string> = { pending: "待发送", requested: "发送结果待核对", uncertain: "结果不确定，需核对", accepted: "机器人接口已接收", failed: "发送失败" };

  return <PortalShell active="shipping">
    <main className="monitoringModule shippingModule">
      <header className="moduleHero"><div><p className="eyebrow">MERCADO LIBRE / SHIPPING</p><h1>在售商品包邮监控</h1><p className="sub">统一查看店铺包邮状态、商品族混合情况和采集间隔内的变化记录</p></div><span className="moduleContext">美客多 API · 14 个授权账号 · 墨西哥</span></header>
      <p className={`statusNotice${error ? " error" : ""}`} role="status" aria-live="polite">{error || (data ? `采集完成：${formatDate(data.updatedAt)} · ${data.run.state === "succeeded" ? "本轮完整" : "本轮存在异常"}${stale ? " · 数据已过期，请检查任务" : ""}` : "正在读取…")}</p>
      <section className="cards" aria-label="数据概览">
        {(["active", "free", "paid", "unknown"] as const).map((key, index) => <article key={key}><span>{["在售商品", "包邮", "不包邮", "未知 / 读取异常"][index]}</span><strong>{data?.counts[key] ?? "—"}</strong></article>)}
      </section>
      <p className="statusNotice warning">{data ? `计划：中国时间 ${data.schedule.times.join(" / ")}。定时任务${data.schedule.enabled ? "已启用" : "待安装启用"}；群通知${data.notification.configured ? "已配置" : "待测试群机器人配置"}。待发送 ${data.notification.pending} 条，结果不确定 ${data.notification.uncertain} 条。每次变化提醒一次；不确定的发送不会自动重发。` : "正在读取任务与通知状态…"}</p>
      <section className="panel">
        <div className="filters">
          <label>店铺<select value={shop} onChange={event => setShop(event.target.value)}><option value="">全部店铺</option>{data?.run.scopes.map(scope => <option key={scope.name} value={scope.name}>{scope.name}</option>)}</select></label>
          <label>状态<select value={flag} onChange={event => setFlag(event.target.value)}><option value="">全部状态</option><option value="free">包邮</option><option value="paid">不包邮</option><option value="unknown">未知</option></select></label>
          <label className="search">商品搜索<input value={search} onChange={event => setSearch(event.target.value)} placeholder="商品 ID / 标题" /></label>
          <button className="primaryAction" type="button" onClick={() => void load()} disabled={loading}>↻ {loading ? "刷新中" : "刷新数据"}</button>
        </div>
        <div className="tableHeading"><div><p className="sectionOverline">LISTING DETAIL</p><h2>在售商品明细</h2></div><span className="muted">当前筛选 {visibleItems.length} 个商品</span></div>
        <div className="tableWrap tall shippingDataTable shippingListingTable"><table><thead><tr><th>店铺</th><th>商品 ID</th><th>标题</th><th>包邮状态</th><th>读取时间（中国）</th></tr></thead><tbody>{visibleItems.map(item => <tr key={`${item.shopName}:${item.itemId}`}><td data-label="店铺">{item.shopName}</td><td data-label="商品 ID">{item.permalink && /^https:\/\/[^/]*mercadolibre\.com\.mx\//.test(item.permalink) ? <a href={item.permalink} target="_blank" rel="noopener noreferrer">{item.itemId}</a> : item.itemId}</td><td data-label="标题">{item.title}</td><td data-label="包邮状态">{shippingFlag(item.freeShipping)}</td><td data-label="读取时间（中国）">{formatDate(item.readAt)}</td></tr>)}</tbody></table></div>
      </section>
      <section className="twoColumn">
        <article className="panel"><div className="tableHeading"><div><p className="sectionOverline">MIXED STATUS</p><h2>混合状态核验</h2></div></div><p className="muted">{data ? `已确认的商品族混合 ${data.counts.mixedFamilies} 组，变体混合候选 ${data.counts.variantMixedCandidates} 个；${data.counts.familyIdMissing} 个商品缺少商品族标识，尚不能完整对应后台“Con y sin envío gratis”。` : "正在读取…"}</p><div className="compactList">{data?.mixedFamilies.map((group, index) => <p key={`${group.shopName}:${index}`}>{group.shopName}：{group.items.map(item => `${item.itemId} ${shippingFlag(item.freeShipping)}`).join("；")}</p>)}</div></article>
        <article className="panel"><div className="tableHeading"><div><p className="sectionOverline">CHANGE LOG</p><h2>变化记录</h2></div></div><p className="muted">记录采集间隔内发现的变化，并非变化发生的精确时刻；首次汇总不算状态变化。</p><div className="tableWrap shippingDataTable shippingEventsTable"><table><thead><tr><th>店铺 / 商品</th><th>变化</th><th>发现时间（中国）</th><th>通知状态</th></tr></thead><tbody>{data?.events.map((event, index) => <tr key={`${event.detectedAt}:${event.itemId}:${index}`}><td data-label="店铺 / 商品">{event.type === "baseline" ? "首次汇总" : `${event.shopName} / ${event.itemId}`}</td><td data-label="变化" className={event.severity === "risk" ? "risk" : ""}>{event.type === "baseline" ? "建立初始基准" : `${shippingFlag(event.from)} → ${shippingFlag(event.to)}`}</td><td data-label="发现时间（中国）">{formatDate(event.detectedAt)}</td><td data-label="通知状态">{deliveryNames[event.delivery] || event.delivery}</td></tr>)}</tbody></table></div></article>
      </section>
      <p className="footnote">{data?.semantics || ""}</p>
    </main>
  </PortalShell>;
}
