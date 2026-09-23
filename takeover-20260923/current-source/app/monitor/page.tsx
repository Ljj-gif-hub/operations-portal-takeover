"use client";

import { useEffect, useMemo, useState } from "react";
import "../interactions.css";
import "../portal.css";

type OpsJob = { id: string; name: string; status: "running" | "succeeded" | "failed" | "blocked" | "unknown"; at?: string; reason?: string; note: string };
type OpsService = { id: string; name: string; status: "online" | "offline" | "degraded" | "unknown"; note: string; at?: string };
type DiskMetric = { id: "root" | "data"; name: string; total_bytes: number | null; used_bytes: number | null; available_bytes: number | null; used_percent: number | null };
type Hardware = { sampled_at: string; status: "ok" | "partial" | "unknown"; cpu_percent: number | null; memory: { total_bytes: number | null; used_bytes: number | null; available_bytes: number | null; used_percent: number | null } | null; disks: DiskMetric[]; uptime_seconds: number | null };
type Change = { id: string; at: string; category: "release" | "service" | "job" | "host"; title: string; detail: string; source: "observed" | "release_marker" };
type OpsResponse = {
  generated_at: string;
  monitor_dir: string;
  release: { active_release: string; available_releases: string[] };
  services: OpsService[];
  jobs: OpsJob[];
  hardware: Hardware;
  changes: Change[];
  warnings: string[];
  errors: string[];
};
type ContentDataRange = { start_date?: string; end_date?: string; synced_at?: string; status?: string; videos?: number; accounts?: number; products?: number };
type ContentShop = { id: string; trend_date?: string; ranges: Record<string, ContentDataRange> };
type HealthData = { service: string; mode: string; release: string; send_enabled: boolean; publish_enabled: boolean; publish_gate: string };

const SHOP_NAMES: Record<string, string> = {
  "7494199220033979767": "HomySpace",
  "7494292581908252468": "YUMIFLY",
  "7496189225174141432": "tcxxctfly",
  "7494550958964049423": "Lotus Bloom",
};

const statusBadge = (status: string) => {
  const map: Record<string, string> = { online: "ok", degraded: "warn", offline: "bad", unknown: "idle", running: "warn", succeeded: "ok", failed: "bad", blocked: "warn" };
  return map[status] || "idle";
};

const prettyTime = (value?: string) => {
  if (!value) return "—";
  const v = new Date(value);
  if (Number.isNaN(v.getTime())) return value;
  return v.toLocaleString();
};

const prettyBytes = (value: number | null | undefined) => value == null ? "—" : `${(value / 1073741824).toFixed(1)} GB`;
const prettyPercent = (value: number | null | undefined) => value == null ? "—" : `${value.toFixed(1)}%`;
const changeCategory: Record<Change["category"], string> = { release: "发布", service: "服务", job: "任务", host: "主机" };
const statusText: Record<string, string> = { online: "在线", offline: "离线", degraded: "退化", unknown: "未知", running: "运行中", succeeded: "已成功", failed: "失败", blocked: "阻断" };

function parseRangeFreshness(ranges: Record<string, ContentDataRange>) {
  const best = ["1","7","30","60"];
  for (const key of best) {
    if (ranges[key]) return ranges[key];
  }
  return Object.values(ranges).at(-1);
}

export function MonitorWorkspace({ actorRole = "employee" }: { actorRole?: "admin" | "employee" | string }) {
  const [jobs, setJobs] = useState<OpsJob[]>([]);
  const [hardware, setHardware] = useState<Hardware | null>(null);
  const [changes, setChanges] = useState<Change[]>([]);
  const [showAllChanges, setShowAllChanges] = useState(false);
  const [services, setServices] = useState<OpsService[]>([]);
  const [health, setHealth] = useState<HealthData | null>(null);
  const [contentFresh, setContentFresh] = useState<ContentShop[]>([]);
  const [release, setRelease] = useState<string>("");
  const [releases, setReleases] = useState<string[]>([]);
  const [dir, setDir] = useState("");
  const [generatedAt, setGeneratedAt] = useState("");
  const [warnings, setWarnings] = useState<string[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [loadError, setLoadError] = useState("");
  const [loading, setLoading] = useState(true);
  const isAdmin = actorRole === "admin";

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      try {
        const [healthRes, monitorRes, contentRes] = await Promise.all([
          fetch("/api/health", { cache: "no-store", signal: controller.signal }),
          fetch("/api/ops-monitor", { cache: "no-store", signal: controller.signal }),
          fetch("/api/data-status", { cache: "no-store", signal: controller.signal }),
        ]);

        if (!healthRes.ok) throw new Error("health接口不可访问");
        const healthPayload = await healthRes.json() as HealthData;
        setHealth(healthPayload);
        setRelease(healthPayload.release || "");

        if (!monitorRes.ok) throw new Error("运行状态暂不可读取，请稍后刷新。");
        if (monitorRes.ok) {
          const monitorPayload = await monitorRes.json() as OpsResponse;
          setServices(monitorPayload.services || []);
          setJobs(monitorPayload.jobs || []);
          setHardware(monitorPayload.hardware || null);
          setChanges(monitorPayload.changes || []);
          setDir(monitorPayload.monitor_dir || "");
          setGeneratedAt(monitorPayload.generated_at || "");
          setWarnings(monitorPayload.warnings || []);
          setErrors(monitorPayload.errors || []);
          setReleases(monitorPayload.release?.available_releases || []);
        }

        if (contentRes.ok) {
          const contentPayload = await contentRes.json();
          setContentFresh(Array.isArray(contentPayload?.shops) ? contentPayload.shops : []);
        } else {
          setContentFresh([]);
        }

        setLoadError("");
        setLoading(false);
      } catch (error: unknown) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setLoadError((error instanceof Error) ? error.message : "监控接口异常");
        setLoading(false);
      }
    };
    void load();
    const timer = window.setInterval(() => { void load(); }, 15000);
    return () => { window.clearInterval(timer); controller.abort(); };
  }, []);

  const freshnessRows = useMemo(() => {
    return contentFresh.map((shop) => {
      const latest = parseRangeFreshness(shop.ranges || {});
      const syncedAt = latest?.synced_at;
      return { id: shop.id, shop: SHOP_NAMES[shop.id] || shop.id, trendDate: shop.trend_date || "—", syncedAt: syncedAt || "—", status: (latest?.status || "unknown") };
    });
  }, [contentFresh]);
  const hostState = errors.length ? "异常" : !generatedAt || hardware?.status !== "ok" || warnings.length ? "待确认" : "已采集";
  const activeServices = services.filter((service) => service.status === "online").length;
  const succeededJobs = jobs.filter((job) => job.status === "succeeded").length;
  const recentChanges = showAllChanges ? changes : changes.slice(0, 8);
  const metrics = [
    { id: "cpu", name: "CPU", value: hardware?.cpu_percent, caption: "采样区间使用率" },
    { id: "memory", name: "内存", value: hardware?.memory?.used_percent, caption: `${prettyBytes(hardware?.memory?.used_bytes)} / ${prettyBytes(hardware?.memory?.total_bytes)}` },
    ...(hardware?.disks?.length ? hardware.disks.map((disk) => ({ id: disk.id, name: disk.name, value: disk.used_percent, caption: `${prettyBytes(disk.used_bytes)} / ${prettyBytes(disk.total_bytes)}` })) : [{ id: "disk", name: "硬盘", value: null, caption: "暂未采集到磁盘容量" }]),
  ];

  if (loading) {
    return <section className="portalLoading" role="status"><b>正在读取监控数据…</b><span>首次读取可能有 3-5 秒延迟。</span></section>;
  }
  if (loadError) {
    return <section className="portalLoading" role="alert"><b>监控读取失败</b><span>{loadError}</span><p>请先确认当前账号已登录并检查网关鉴权。</p></section>;
  }

  return <main className="moduleShell opsBoard"><section className="content">
    <header className="opsHero">
      <div><p className="eyebrow">OPERATIONS / LIVE OVERVIEW</p><h1>运营监控</h1><p className="sub">服务器、自动任务与内容数据，一个页面看清。</p></div>
      <div className="opsHeroStatus"><span className={`monitorBadge ${hostState === "异常" ? "bad" : hostState === "已采集" ? "ok" : "warn"}`}>{hostState}</span><small>{generatedAt ? `最近采集 ${prettyTime(generatedAt)}` : "尚无采集快照"}</small></div>
    </header>

    <section className="opsSnapshot" aria-label="运行概览">
      <article><span>主机采样</span><strong>{hardware?.status === "ok" ? "实时" : "未知"}</strong><small>15 秒刷新 · 超过 45 秒视为过期</small></article>
      <article><span>在线服务</span><strong>{services.length ? `${activeServices} / ${services.length}` : "—"}</strong><small>未知不计入在线</small></article>
      <article><span>最近任务成功</span><strong>{jobs.length ? `${succeededJobs} / ${jobs.length}` : "—"}</strong><small>仅统计最后一次执行结果</small></article>
      <article><span>当前版本</span><strong className="opsReleaseValue">{health?.release || release || "未知"}</strong><small>{dir || "状态采集未接入"}</small></article>
    </section>

    {(errors.length > 0 || warnings.length > 0) && <section className={`opsAttention ${errors.length ? "error" : "warning"}`} aria-label="待处理事项">
      <strong>{errors.length ? "监控异常" : "待确认事项"} <span>{errors.length + warnings.length}</span></strong>
      <ul>{[...errors, ...warnings].map((item, index) => <li key={`${index}-${item}`}>{item}</li>)}</ul>
    </section>}

    <div className="opsWidgetGrid">
      <section className="panel opsWidget opsResources">
        <div className="panelHead"><div><p className="opsWidgetOverline">HOST / RESOURCE</p><h2>服务器状态</h2><p>Ubuntu 宿主机 · 只读采样</p></div><span className="smallText">{hardware?.status === "unknown" ? "采样未知或已过期" : prettyTime(hardware?.sampled_at)}</span></div>
        <div className="monitorHardwareGrid">{metrics.map((metric) => <article className="monitorHardwareCard" key={metric.id}>
          <span>{metric.name}</span><strong>{prettyPercent(metric.value)}</strong><div className="monitorMeter" role="meter" aria-label={`${metric.name}使用率`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={metric.value ?? undefined}><span style={{ width: `${metric.value ?? 0}%` }} /></div><small>{metric.value == null && metric.id === "cpu" ? "等待下一次采样" : metric.caption}</small>
        </article>)}</div>
        <p className="monitorHardwareNote">{hardware?.uptime_seconds != null ? `已运行约 ${Math.floor(hardware.uptime_seconds / 3600)} 小时 · ` : ""}CPU 是采样区间均值；内存按 MemAvailable 估算。缺失或过期数据不显示为零。</p>
      </section>

      <section className="panel opsWidget opsTasks">
        <div className="panelHead"><div><p className="opsWidgetOverline">AUTOMATION / JOBS</p><h2>自动任务</h2><p>最近一条可执行结果，不代表业务验收</p></div><span className="opsCount">{jobs.length}</span></div>
        <div className="opsCompactList">{jobs.length === 0 ? <div className="emptyState">尚未读到任务状态</div> : jobs.map((job) => <article key={job.id}>
          <div><strong>{job.name}</strong><mark className={`monitorBadge ${statusBadge(job.status)}`}>{statusText[job.status]}</mark></div><p>{job.note}</p><small>{prettyTime(job.at)}{job.reason ? ` · ${job.reason}` : ""}</small>
        </article>)}</div>
      </section>

      <section className="panel opsWidget opsFreshness">
        <div className="panelHead"><div><p className="opsWidgetOverline">CONTENT / WATERMARK</p><h2>内容数据新鲜度</h2><p>四店同步快照 · 保留各店真实水位</p></div><span className="opsCount">{freshnessRows.length}</span></div>
        <div className="opsShopGrid">{freshnessRows.length === 0 ? <div className="emptyState">未读取到内容快照；不会把空值显示为零。</div> : freshnessRows.map((row) => <article key={row.id}>
          <div><strong>{row.shop}</strong><span className={`monitorBadge ${row.status === "succeeded" ? "ok" : statusBadge(row.status)}`}>{statusText[row.status] || row.status}</span></div><p>趋势截至 <b>{row.trendDate}</b></p><small>最近同步 {prettyTime(row.syncedAt)}</small>
        </article>)}</div>
      </section>

      <section className="panel opsWidget opsServices">
        <div className="panelHead"><div><p className="opsWidgetOverline">SERVICES / RELEASE</p><h2>服务与发布</h2><p>服务在线与数据成功分开判断</p></div></div>
        <div className="opsReleaseLine"><span>运行版本</span><strong>{release || "未知"}</strong></div>
        <div className="opsCompactList">{services.length === 0 ? <div className="emptyState">尚未读到服务状态</div> : services.map((service) => <article key={service.id}>
          <div><strong>{service.name}</strong><mark className={`monitorBadge ${statusBadge(service.status)}`}>{statusText[service.status]}</mark></div><p>{service.note}</p><small>{prettyTime(service.at)}</small>
        </article>)}</div>
        {isAdmin && <p className="opsReleaseHistory">可见历史版本：{releases.length ? releases.slice(0, 4).join(" / ") : "暂无"}</p>}
      </section>

      <section className="panel opsWidget opsChanges">
        <div className="panelHead"><div><p className="opsWidgetOverline">ACTIVITY / LAST 30 DAYS</p><h2>服务器变化日志</h2><p>发布标记与采集开始后的状态变化，不包含原始系统日志或凭据</p></div><span className="opsCount">{changes.length} 条</span></div>
        {changes.length === 0 ? <div className="emptyState">暂无可核实的近 30 天变更；监控接入前未记录的操作不会补写为已发生。</div> : <ol className="monitorTimeline">{recentChanges.map((event) => <li key={event.id}>
          <time dateTime={event.at}>{prettyTime(event.at)}</time><div><span className="monitorBadge idle">{changeCategory[event.category]}</span><strong>{event.title}</strong><p>{event.detail}</p><small>{event.source === "release_marker" ? "发布文件标记" : "状态采集对比"}</small></div>
        </li>)}</ol>}
        {changes.length > 8 && <button className="monitorMore" type="button" onClick={() => setShowAllChanges(!showAllChanges)}>{showAllChanges ? "收起日志" : `查看全部 ${changes.length} 条`}</button>}
      </section>
    </div>
    <p className="opsFootnote">只读运行总览 · 任务成功、数据质量和外部写入验收是不同状态。</p>
  </section></main>;
}

export default function MonitorPage() {
  const [role, setRole] = useState("employee");
  useEffect(() => {
    const controller = new AbortController();
    fetch("/auth/me", { cache: "no-store", signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(payload => { if (!controller.signal.aborted) setRole(payload?.user?.role || "employee"); })
      .catch(() => {});
    return () => controller.abort();
  }, []);
  return <MonitorWorkspace actorRole={role} />;
}
