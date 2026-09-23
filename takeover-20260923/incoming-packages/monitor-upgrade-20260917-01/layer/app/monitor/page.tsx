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

  const summaryCards = useMemo(() => {
    const contentJob = jobs.find((j) => j.id === "content-sync");
    const shippingJob = jobs.find((j) => j.id === "shipping-monitor");
    const tacosJob = jobs.find((j) => j.id === "tacos-daily");
    return [
      { label: "控制台版本", value: health?.release || release || "local", tone: "blue", hint: isAdmin ? "版本/切换发布" : "读取当前发布版本" },
      { label: "内容同步", value: contentJob?.status || "unknown", tone: contentJob?.status === "succeeded" ? "green" : contentJob?.status === "running" ? "blue" : "warn", hint: contentJob?.note || "未读到同步任务状态" },
      { label: "包邮监控", value: shippingJob?.status || "unknown", tone: shippingJob?.status === "succeeded" ? "green" : shippingJob?.status === "running" ? "blue" : "warn", hint: shippingJob?.note || "未检测到包邮作业" },
      { label: "TACOS 报表", value: tacosJob?.status || "unknown", tone: tacosJob?.status === "succeeded" ? "green" : tacosJob?.status === "running" ? "blue" : "warn", hint: tacosJob?.note || "未检测到日报任务" },
    ].map((card, idx) => ({ ...card, key: `${card.label}-${idx}` }));
  }, [health?.release, release, jobs, isAdmin]);

  const freshnessRows = useMemo(() => {
    return contentFresh.map((shop) => {
      const latest = parseRangeFreshness(shop.ranges || {});
      const syncedAt = latest?.synced_at;
      return { id: shop.id, shop: SHOP_NAMES[shop.id] || shop.id, trendDate: shop.trend_date || "—", syncedAt: syncedAt || "—", status: (latest?.status || "unknown") };
    });
  }, [contentFresh]);

  if (loading) {
    return <section className="portalLoading" role="status"><b>正在读取监控数据…</b><span>首次读取可能有 3-5 秒延迟。</span></section>;
  }
  if (loadError) {
    return <section className="portalLoading" role="alert"><b>监控读取失败</b><span>{loadError}</span><p>请先确认当前账号已登录并检查网关鉴权。</p></section>;
  }

  return <main className="moduleShell">
    <section className="content">
      <header>
        <div>
          <p className="eyebrow">Operations Monitor</p>
          <h1>运营监控</h1>
          <p className="sub">只读看板（主机资源、近 30 天变化、服务任务与数据新鲜度）</p>
        </div>
        <div className="controls">
          <span className="smallText">{generatedAt ? `数据时间：${prettyTime(generatedAt)}` : "未获取到采集时间"}</span>
        </div>
      </header>

      <section className="kpis">
        {summaryCards.map((item) => (
          <article key={item.key} className={`kpi ${item.tone === "blue" ? "blue" : item.tone === "green" ? "cyan" : item.tone === "warn" ? "orange" : "violet"}`}>
            <p>{item.label}</p>
            <strong>{item.value}</strong>
            <span>{item.hint}</span>
          </article>
        ))}
      </section>

      {errors.length > 0 && (
        <section className="monitorAlert error">
          <strong>监控异常</strong>
          <ul>{errors.map((item) => <li key={item}>{item}</li>)}</ul>
        </section>
      )}
      {warnings.length > 0 && (
        <section className="monitorAlert warning">
          <strong>待确认</strong>
          <ul>{warnings.map((item) => <li key={item}>{item}</li>)}</ul>
        </section>
      )}

      <section className="panel monitorHardware">
        <div className="panelHead"><div><h2>服务器状态</h2><p>Ubuntu 宿主机只读采样；页面每 15 秒刷新一次</p></div>
          <span className="smallText">{hardware?.status === "unknown" ? "采样未知或已过期" : `采样时间：${prettyTime(hardware?.sampled_at)}`}</span>
        </div>
        <div className="monitorHardwareGrid">
          {[
            { id: "cpu", name: "CPU", value: hardware?.cpu_percent, caption: hardware?.cpu_percent == null ? "等待下一次采样计算区间使用率" : "采样区间使用率" },
            { id: "memory", name: "内存", value: hardware?.memory?.used_percent, caption: `${prettyBytes(hardware?.memory?.used_bytes)} / ${prettyBytes(hardware?.memory?.total_bytes)}` },
            ...(hardware?.disks?.length ? hardware.disks.map(disk => ({ id: disk.id, name: disk.name, value: disk.used_percent, caption: `${prettyBytes(disk.used_bytes)} / ${prettyBytes(disk.total_bytes)}` })) : [{ id: "disk", name: "硬盘", value: null, caption: "暂未采集到磁盘容量" }]),
          ].map(metric => <article className="monitorHardwareCard" key={metric.id}>
            <span>{metric.name}</span><strong>{prettyPercent(metric.value)}</strong><small>{metric.caption}</small>
            <div className="monitorMeter" role="meter" aria-label={`${metric.name}使用率`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={metric.value ?? undefined}>
              <span style={{ width: `${metric.value ?? 0}%` }} />
            </div>
          </article>)}
        </div>
        <p className="monitorHardwareNote">{hardware?.uptime_seconds != null ? `宿主机运行约 ${Math.floor(hardware.uptime_seconds / 3600)} 小时；` : ""}CPU 为采样区间均值，内存按 MemAvailable 估算，硬盘显示可用容量；缺失或超过 45 秒的数据标为未知。</p>
      </section>

      <section className="panel monitorChanges">
        <div className="panelHead"><div><h2>服务器变化日志</h2><p>近 30 天 · 发布标记与监控开始后的状态变化；不展示原始系统日志或凭据</p></div>
          <span className="smallText">{changes.length} 条</span>
        </div>
        {changes.length === 0 ? <div className="emptyState">暂无可核实的近 30 天变更；监控接入前未记录的操作不会补写为已发生。</div> :
          <ol className="monitorTimeline">{(showAllChanges ? changes : changes.slice(0, 10)).map(event => <li key={event.id}>
            <time dateTime={event.at}>{prettyTime(event.at)}</time>
            <div><span className="monitorBadge idle">{changeCategory[event.category]}</span><strong>{event.title}</strong><p>{event.detail}</p>
              <small>{event.source === "release_marker" ? "发布文件标记" : "状态采集对比"}</small></div>
          </li>)}</ol>}
        {changes.length > 10 && <button className="monitorMore" type="button" onClick={() => setShowAllChanges(!showAllChanges)}>{showAllChanges ? "收起" : `查看全部 ${changes.length} 条`}</button>}
      </section>

      <section className={`panel ${isAdmin ? "monitorTwoCol" : "monitorOneCol"}`}>
        <div className="panelHead"><div><h2>运行项目与服务状态</h2><p>按服务状态展示：在线 / 退化 / 未知</p></div></div>
        <div className="monitorServiceList">
          <div><strong>发布状态</strong></div>
          <div>当前版本：{release || "未知"}</div>
          <div>可见历史版本：{releases.length ? releases.slice(0, 4).join(" / ") : "暂无历史版本"}</div>
          <div>状态采集：{dir || "未接入"}</div>
          {services.map((service) => (
            <div className="monitorServiceItem" key={service.id}>
              <span>{service.name}</span>
              <mark className={`monitorBadge ${statusBadge(service.status)}`}>{service.status}</mark>
              <small>{service.note}</small>
              <em>{prettyTime(service.at)}</em>
            </div>
          ))}
        </div>
      </section>

      <section className="grid">
        <article className="panel">
          <div className="panelHead"><div><h2>内容数据新鲜度</h2><p>来源于同步快照；空值说明未覆盖到新采样</p></div></div>
          <div className="monitorGrid">
            {freshnessRows.length === 0 && <div className="emptyState">未读取到内容快照（若本地环境未启用内容数据，请确认 /api/data-status）</div>}
            {freshnessRows.map((row) => (
              <article key={row.id} className="monitorItem">
                <strong>{row.shop}</strong>
                <p>趋势截至：{row.trendDate}</p>
                <p>同步时间：{prettyTime(row.syncedAt)}</p>
                <span className={`monitorBadge ${row.status === "succeeded" ? "ok" : statusBadge(row.status)}`}>同步{row.status}</span>
              </article>
            ))}
          </div>
        </article>
        {isAdmin && (
          <article className="panel">
            <div className="panelHead"><div><h2>定时任务（管理员）</h2><p>只读清单：最后一条可执行结果</p></div></div>
            <div className="monitorJobs">
              {jobs.map((job) => (
                <article className="monitorJob" key={job.id}>
                  <header><strong>{job.name}</strong><mark className={`monitorBadge ${statusBadge(job.status)}`}>{job.status}</mark></header>
                  <p>{job.note}</p>
                  <small>{prettyTime(job.at)} {job.reason ? ` · ${job.reason}` : ""}</small>
                </article>
              ))}
            </div>
          </article>
        )}
      </section>
      {!isAdmin && <p className="freshNote">当前页面只读展示运行摘要。</p>}
    </section>
  </main>;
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
