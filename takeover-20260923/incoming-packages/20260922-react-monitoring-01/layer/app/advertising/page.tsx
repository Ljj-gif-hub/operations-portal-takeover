"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { PortalShell } from "../portal-shell";

type AdvertisingDate = { date: string; state: string };
type AdvertisingScope = { id: string; name: string; state: string; rows: number; error_code?: string };
type AdvertisingProduct = {
  store_id: string;
  store_name: string;
  item_id: string;
  title: string;
  external_id: string;
  tacos: number;
  acos: number;
  cost: number;
  total_amount: number;
  organic_units_amount: number;
  clicks: number;
  prints: number;
  units_quantity: number;
};
type AdvertisingSnapshot = {
  business_date: string;
  updated_at: string;
  products: AdvertisingProduct[];
  run: { state: string; effects: { write_state: string }; scopes: AdvertisingScope[] };
};

const labels: Record<string, string> = {
  succeeded: "已完成",
  partial: "部分完成",
  failed: "失败",
  blocked: "受阻",
  verified: "机器人已接受",
  not_requested: "未发送",
  uncertain: "结果不确定，请先核对群记录",
  failed_send: "发送失败",
};
const formatNumber = (value: number) => Number(value).toLocaleString("zh-CN", { maximumFractionDigits: 2 });
const formatPercent = (value: number) => `${Number(value).toFixed(2)}%`;

async function getJson<T>(path: string): Promise<T> {
  const response = await fetch(path, { cache: "no-store" });
  if (response.status === 401) {
    window.location.assign("/login");
    throw new Error("请重新登录");
  }
  const data = await response.json();
  if (!response.ok) throw new Error(data.message || "数据加载失败");
  return data;
}

function csvValue(value: unknown) {
  let text = String(value ?? "");
  if (/^[=+@\-\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

export default function AdvertisingPage() {
  const [dates, setDates] = useState<AdvertisingDate[]>([]);
  const [selectedDate, setSelectedDate] = useState("");
  const [snapshot, setSnapshot] = useState<AdvertisingSnapshot | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [newerMessage, setNewerMessage] = useState("");
  const [store, setStore] = useState("");
  const [mode, setMode] = useState<"alerts" | "all">("alerts");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);

  const loadDay = useCallback(async (date: string, checkNewer = false) => {
    if (!date) return;
    setError("");
    setLoading(true);
    setNewerMessage("");
    try {
      const next = await getJson<AdvertisingSnapshot>(`/api/advertising/day?date=${encodeURIComponent(date)}`);
      setSnapshot(next);
      setSelectedDate(next.business_date);
      setStore("");
      setPage(0);
      window.history.replaceState(null, "", `/advertising?date=${next.business_date}`);
      if (checkNewer) {
        const status = await getJson<{ business_date: string; state: string }>("/api/advertising/status");
        if (status.business_date > next.business_date) setNewerMessage(`；较新日期 ${status.business_date} 采集${labels[status.state] || status.state}，当前显示历史结果。`);
      }
    } catch (loadError) {
      setSnapshot(null);
      setError(loadError instanceof Error ? loadError.message : "数据加载失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const index = await getJson<{ dates: AdvertisingDate[] }>("/api/advertising/index");
        if (!active) return;
        setDates(index.dates);
        if (!index.dates.length) throw new Error("尚无已验证的每日数据。");
        const requested = new URL(window.location.href).searchParams.get("date");
        const initial = requested && index.dates.some(item => item.date === requested) ? requested : index.dates[0].date;
        setSelectedDate(initial);
        await loadDay(initial, true);
      } catch (loadError) {
        if (active) {
          setLoading(false);
          setError(loadError instanceof Error ? loadError.message : "数据加载失败");
        }
      }
    })();
    return () => { active = false; };
  }, [loadDay]);

  const filtered = useMemo(() => {
    const query = search.toLowerCase().trim();
    return [...(snapshot?.products || [])]
      .filter(product => (!store || product.store_id === store) && (mode === "all" || product.tacos > 4) && (!query || [product.item_id, product.title, product.external_id].some(value => String(value).toLowerCase().includes(query))))
      .sort((left, right) => right.tacos - left.tacos || left.item_id.localeCompare(right.item_id));
  }, [mode, search, snapshot, store]);

  useEffect(() => setPage(0), [mode, search, store]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / 50));
  const visibleProducts = filtered.slice(page * 50, (page + 1) * 50);
  const successfulScopes = snapshot?.run.scopes.filter(scope => scope.state === "succeeded").length || 0;
  const runStatus = snapshot ? `${labels[snapshot.run.state] || snapshot.run.state} · ${snapshot.run.scopes.length - successfulScopes} 家店未采集，不计作零数据 · 提醒：${labels[snapshot.run.effects.write_state] || snapshot.run.effects.write_state}${newerMessage}` : "正在加载采集状态…";

  const exportCsv = () => {
    if (!snapshot) return;
    const rows: unknown[][] = [
      ["日期", "店铺", "产品ID", "目录或系列ID", "TACOS(%)", "ACOS(%)", "花费(API原币种)", "广告销售额", "自然销售额", "点击", "曝光", "广告销量"],
      ...filtered.map(product => [snapshot.business_date, product.store_name, product.item_id, product.external_id, product.tacos, product.acos, product.cost, product.total_amount, product.organic_units_amount, product.clicks, product.prints, product.units_quantity]),
    ];
    const blob = new Blob([`\ufeff${rows.map(row => row.map(csvValue).join(",")).join("\r\n")}`], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `TACOS-${snapshot.business_date}.csv`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return <PortalShell active="advertising">
    <main className="monitoringModule advertisingModule">
      <header className="moduleHero"><div><p className="eyebrow">MERCADO LIBRE / ADVERTISING</p><h1>广告 TACOS 监控</h1><p className="sub">每天 09:30（北京时间）检查墨西哥城前一天数据，历史保留三个月</p></div><span className="moduleContext">美客多 · 墨西哥站 · Product Ads</span></header>
      {error && <div className="statusNotice error" role="alert">{error}</div>}
      <div className={`statusNotice${snapshot && successfulScopes < snapshot.run.scopes.length ? " partial" : ""}`} role="status" aria-live="polite">{loading && !snapshot ? "正在加载采集状态…" : runStatus}</div>
      <section className="cards" aria-label="数据概览">
        <article><span>统计日期</span><strong>{snapshot?.business_date || "—"}</strong></article>
        <article><span>TACOS 超过 4%</span><strong className="alertMetric">{snapshot ? snapshot.products.filter(product => product.tacos > 4).length : "—"}</strong></article>
        <article><span>已采集产品</span><strong>{snapshot ? formatNumber(snapshot.products.length) : "—"}</strong></article>
        <article><span>店铺覆盖</span><strong>{snapshot ? `${successfulScopes} / ${snapshot.run.scopes.length}` : "—"}</strong></article>
      </section>
      <section className="panel">
        <div className="filters">
          <label>业务日期<select aria-label="业务日期" value={selectedDate} onChange={event => { setSelectedDate(event.target.value); void loadDay(event.target.value); }}>{dates.map(item => <option key={item.date} value={item.date}>{item.date} · {labels[item.state] || item.state}</option>)}</select></label>
          <label>店铺<select value={store} onChange={event => setStore(event.target.value)}><option value="">全部店铺</option>{snapshot?.run.scopes.map(scope => <option key={scope.id} value={scope.id}>{scope.name}</option>)}</select></label>
          <label className="search">产品搜索<input value={search} onChange={event => setSearch(event.target.value)} placeholder="产品 ID、目录 ID 或标题" /></label>
          <label>数据范围<select value={mode} onChange={event => setMode(event.target.value as "alerts" | "all")}><option value="alerts">TACOS &gt; 4%</option><option value="all">全部产品</option></select></label>
          <button className="primaryAction" type="button" onClick={exportCsv} disabled={!snapshot || loading}>↓ 导出 CSV</button>
        </div>
        <div className="tableHeading"><div><p className="sectionOverline">PRODUCT DETAIL</p><h2>产品明细 <span>{filtered.length} 个产品</span></h2></div><span className="muted">{snapshot ? `采集于 ${new Date(snapshot.updated_at).toLocaleString()}` : ""}</span></div>
        <div className="tableWrap"><table><thead><tr><th>店铺 / 产品</th><th>目录或系列 ID</th><th>TACOS ↓</th><th>ACOS</th><th>广告花费*</th><th>广告销售额*</th><th>自然销售额*</th><th>点击 / 曝光</th><th>广告销量</th></tr></thead><tbody>{visibleProducts.map(product => <tr key={`${product.store_id}:${product.item_id}`}><td><small>{product.store_name}</small><strong>{product.item_id}</strong><small>{product.title}</small></td><td>{product.external_id}</td><td className={product.tacos > 4 ? "hot" : ""}>{formatPercent(product.tacos)}</td><td>{formatPercent(product.acos)}</td><td>{formatNumber(product.cost)}</td><td>{formatNumber(product.total_amount)}</td><td>{formatNumber(product.organic_units_amount)}</td><td>{formatNumber(product.clicks)} / {formatNumber(product.prints)}</td><td>{formatNumber(product.units_quantity)}</td></tr>)}</tbody></table></div>
        {!filtered.length && <p className="emptyState">当前筛选无匹配产品。</p>}
        <footer className="monitoringFooter"><span>第 {Math.min(page + 1, totalPages)} / {totalPages} 页</span><div><button type="button" disabled={page === 0} onClick={() => setPage(value => Math.max(0, value - 1))}>‹ 上一页</button><button type="button" disabled={(page + 1) * 50 >= filtered.length} onClick={() => setPage(value => Math.min(totalPages - 1, value + 1))}>下一页 ›</button></div></footer>
      </section>
      <details className="panel"><summary>店铺采集与提醒状态</summary><div className="scopeList">{snapshot?.run.scopes.map(scope => <div key={scope.id}>{scope.name}：{labels[scope.state] || scope.state}{scope.state === "succeeded" ? `，${scope.rows} 个产品` : `，${scope.error_code}`}</div>)}</div></details>
      <p className="footnote">TACOS 为 API 直接返回的产品级指标。目录或系列 ID 供后台分组对照，可能包含多个产品。* 金额为 API 原值；无币种字段时不换汇、不跨币种合计。数据是当次采集快照，后续广告归因可能修订。</p>
    </main>
  </PortalShell>;
}
