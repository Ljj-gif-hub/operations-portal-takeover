"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { PortalShell } from "../portal-shell";

type TaxPeriod = { rates: { isr: number; iva: number }; coverage: number; coveredOrders?: number; orders: number; coveredPayments?: number };
type TaxChild = { sellerId?: string; state: string; error_code?: string; current?: TaxPeriod; previous?: TaxPeriod };
type TaxScope = { accountId: string; name?: string; state: string; error_code?: string; children: TaxChild[] };
type TaxAlert = { accountId: string; shopName: string; businessDate: string; kind: string; code: string; tax: string; previousRate: number; currentRate: number; deltaPp: number; message: string; delivery: string; detectedAt: string };
type TaxData = {
  businessDate: string;
  updatedAt: string;
  state: string;
  scopes: TaxScope[];
  alerts: TaxAlert[];
  thresholds: { rateChangePp: number; paymentOutlierPp: number; minPayments: number; minCoverage: number };
};
type VisibleTaxRow = TaxChild & { name: string; accountId: string; accountState?: string };

const formatPercent = (value?: number) => Number.isFinite(value) ? `${Number(value).toFixed(2)}%` : "—";
const formatTime = (value?: string) => value ? new Date(value).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false }) : "—";
const collectionState = (value: string) => value === "succeeded" ? "正常" : value === "partial" ? "数据不完整" : value === "blocked" ? "授权受阻" : "采集失败";
const deliveryState = (value: string) => value === "accepted" ? "机器人已接收" : value === "pending" ? "待发送" : value === "uncertain" ? "发送结果待核对" : value === "failed" ? "发送失败" : "请求中";

export default function TaxPage() {
  const [data, setData] = useState<TaxData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [shop, setShop] = useState("");

  const load = useCallback(async () => {
    setError("");
    setLoading(true);
    try {
      const response = await fetch("/api/tax/status", { cache: "no-store" });
      if (response.status === 401) {
        window.location.assign("/login");
        return;
      }
      if (!response.ok) throw new Error("税率数据暂不可用，请联系管理员");
      const next = await response.json() as TaxData;
      if (!Array.isArray(next.scopes) || !Array.isArray(next.alerts)) throw new Error("税率数据格式有误");
      setData(next);
      setShop(current => current && next.scopes.some(scope => scope.accountId === current) ? current : "");
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "税率数据暂不可用，请联系管理员");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const rows = useMemo<VisibleTaxRow[]>(() => data?.scopes.flatMap(account => account.children.length ? account.children.map(child => ({ ...child, name: account.name || account.accountId, accountId: account.accountId, accountState: account.state })) : [{ name: account.name || account.accountId, accountId: account.accountId, state: account.state, error_code: account.error_code }]) || [], [data]);
  const visibleRows = rows.filter(row => !shop || row.accountId === shop);
  const visibleAlerts = useMemo(() => data?.alerts.filter(alert => !shop || alert.accountId === shop).sort((left, right) => right.detectedAt.localeCompare(left.detectedAt)) || [], [data, shop]);
  const successfulScopes = data?.scopes.filter(scope => scope.state === "succeeded").length || 0;
  const childCount = data?.scopes.reduce((total, scope) => total + scope.children.length, 0) || 0;
  const stateLabel = data?.state === "succeeded" ? "全部完成" : data?.state === "partial" ? "部分完成" : data?.state === "blocked" ? "授权受阻" : "采集失败";

  return <PortalShell active="tax">
    <main className="monitoringModule taxModule">
      <header className="moduleHero"><div><p className="eyebrow">MERCADO LIBRE / WITHHOLDING TAX</p><h1>每日代扣税率监控</h1><p className="sub">对比墨西哥城订单创建日的 ISR 与 IVA 实际代扣率，识别日变化和单笔偏离</p></div><span className="moduleContext">美客多账单 API · 墨西哥站</span></header>
      <p className={`statusNotice${error ? " error" : ""}`} role="status" aria-live="polite">{error || (data ? `业务日期：${data.businessDate}（墨西哥城） · 最近采集：${formatTime(data.updatedAt)}（中国） · ${stateLabel}` : "正在读取…")}</p>
      <section className="cards" aria-label="数据概览">
        {[['已授权账号', data?.scopes.length], ['墨西哥子店', childCount], ['完整账号', successfulScopes], ['异常记录', data?.alerts.length]].map(([label, value]) => <article key={String(label)}><span>{label}</span><strong>{value ?? "—"}</strong></article>)}
      </section>
      <p className="statusNotice info">按墨西哥城订单创建日归属，统计 ISR 与 IVA 的实际代扣金额 ÷ 对应计税基数。比较前一日与再前一日；未出账订单不按零税率计算。</p>
      <section className="panel">
        <div className="filters"><label>店铺<select value={shop} onChange={event => setShop(event.target.value)}><option value="">全部店铺</option>{data?.scopes.map(scope => <option key={scope.accountId} value={scope.accountId}>{scope.name || scope.accountId}</option>)}</select></label><button className="primaryAction" type="button" onClick={() => void load()} disabled={loading}>↻ {loading ? "刷新中" : "刷新数据"}</button></div>
        <div className="tableHeading"><div><p className="sectionOverline">WITHHOLDING DETAIL</p><h2>店铺税率明细</h2></div></div>
        <div className="tableWrap"><table><thead><tr><th>店铺</th><th>昨日 ISR</th><th>前日 ISR</th><th>昨日 IVA</th><th>前日 IVA</th><th>账单覆盖</th><th>付款样本</th><th>状态</th></tr></thead><tbody>{visibleRows.map((row, index) => <tr key={`${row.accountId}:${row.sellerId || index}`} data-state={row.state}><td>{row.name}{row.sellerId && row.sellerId !== row.accountId ? ` · ${row.sellerId}` : ""}</td><td>{formatPercent(row.current?.rates.isr)}</td><td>{formatPercent(row.previous?.rates.isr)}</td><td>{formatPercent(row.current?.rates.iva)}</td><td>{formatPercent(row.previous?.rates.iva)}</td><td>{row.current ? `${Math.round(row.current.coverage * 100)}% (${row.current.coveredOrders ?? Math.round(row.current.coverage * row.current.orders)}/${row.current.orders}单)` : "—"}</td><td>{row.current?.coveredPayments ?? "—"}</td><td>{row.error_code ? `${collectionState(row.state)} · ${row.error_code}` : collectionState(row.state)}</td></tr>)}</tbody></table></div>
      </section>
      <section className="panel"><div className="tableHeading"><div><p className="sectionOverline">ALERTS</p><h2>异常与提醒</h2></div></div><p className="muted">日税率变化达到 0.25 个百分点，或单笔付款偏离前日基准至少 0.5 个百分点时提醒；账单缺失或采集失败会单独标记。</p><div className="alertList">{!visibleAlerts.length && <p>近 7 天没有待展示的异常。</p>}{visibleAlerts.map((alert, index) => <article className="alert" key={`${alert.accountId}:${alert.detectedAt}:${index}`}><strong>{alert.shopName} · {alert.businessDate}</strong><p>{alert.kind === "tax" && alert.code === "rate-change" ? `${alert.tax.toUpperCase()} ${formatPercent(alert.previousRate)} → ${formatPercent(alert.currentRate)}（${alert.deltaPp > 0 ? "+" : ""}${alert.deltaPp.toFixed(2)} 个百分点）` : alert.message}</p><small>提醒状态：{deliveryState(alert.delivery)}</small></article>)}</div></section>
      <p className="footnote">{data ? `提醒阈值：日税率变化 ≥ ${data.thresholds.rateChangePp} 个百分点；单笔偏离 ≥ ${data.thresholds.paymentOutlierPp} 个百分点；可比付款 ≥ ${data.thresholds.minPayments} 笔；账单覆盖率 ≥ ${Math.round(data.thresholds.minCoverage * 100)}%。首次没有可比数据、样本不足或账单未齐时不判定税率变化。` : ""}</p>
    </main>
  </PortalShell>;
}
