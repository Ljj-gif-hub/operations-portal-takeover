import { open } from "node:fs/promises";
import { join } from "node:path";

type RecordValue = Record<string, unknown>;
type JobStatus = "running" | "succeeded" | "failed" | "blocked" | "unknown";
type ServiceStatus = "online" | "offline" | "degraded" | "unknown";
type Service = { id: string; name: string; status: ServiceStatus; note: string; at?: string };
type Job = { id: string; name: string; status: JobStatus; note: string; at?: string; reason?: string };

const MAX_SNAPSHOT_BYTES = 2 * 1024 * 1024;
const MAX_SNAPSHOT_AGE_MS = 3 * 60 * 1000;
const MAX_CLOCK_SKEW_MS = 60 * 1000;
const MAX_HARDWARE_AGE_MS = 45 * 1000;
const CHANGE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const JOB_NAMES: Record<string, string> = {
  "content-sync": "内容同步",
  "shipping-monitor": "包邮监控",
  "tacos-daily": "TACOS 日报",
  "listing-connector": "上架连接发布链路",
};
const jobStatuses = new Set<JobStatus>(["running", "succeeded", "failed", "blocked", "unknown"]);
const serviceStatuses = new Set<ServiceStatus>(["online", "offline", "degraded", "unknown"]);
const headers = { "Cache-Control": "no-store", "Content-Type": "application/json; charset=utf-8" };

function record(value: unknown): RecordValue | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : undefined;
}

function identifier(value: unknown): string | undefined {
  return typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(value) ? value : undefined;
}

function changeIdentifier(value: unknown): string | undefined {
  return typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,119}$/.test(value) ? value : undefined;
}

function timestamp(value: unknown): string | undefined {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(value)) return undefined;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : undefined;
}

function safeText(value: unknown, fallback = ""): string {
  if (typeof value !== "string") return fallback;
  return value
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/(?:[a-zA-Z]:[\\/]|\/)[^\s，。；、<>"']+/g, "[路径已隐藏]")
    .replace(/\b(?:bearer\s+\S+|(?:token|secret|password|cookie|authorization|api[_-]?key)\s*[:=]\s*\S+)/gi, "[敏感信息已隐藏]")
    .trim().slice(0, 240) || fallback;
}

function notices(value: unknown): string[] {
  return Array.isArray(value) ? value.slice(0, 20).map(item => safeText(item)).filter(Boolean) : [];
}

function nonnegative(value: unknown, limit = Number.MAX_SAFE_INTEGER): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= limit ? value : null;
}

function percent(value: unknown): number | null {
  return nonnegative(value, 100);
}

function hardwarePayload(value: unknown, stale: boolean) {
  const source = record(value);
  const sampledAt = timestamp(source?.sampled_at) || "";
  const age = sampledAt ? Date.now() - Date.parse(sampledAt) : Number.POSITIVE_INFINITY;
  const valid = !stale && age <= MAX_HARDWARE_AGE_MS && age >= -MAX_CLOCK_SKEW_MS;
  const memory = record(source?.memory);
  const disks = Array.isArray(source?.disks) ? source.disks : [];
  return {
    sampled_at: sampledAt,
    status: valid && (source?.status === "ok" || source?.status === "partial") ? source.status : "unknown",
    cpu_percent: valid ? percent(source?.cpu_percent) : null,
    memory: valid && memory ? {
      total_bytes: nonnegative(memory.total_bytes), used_bytes: nonnegative(memory.used_bytes),
      available_bytes: nonnegative(memory.available_bytes), used_percent: percent(memory.used_percent),
    } : null,
    disks: valid ? disks.slice(0, 2).flatMap(item => {
      const disk = record(item);
      if (disk?.id !== "root" && disk?.id !== "data") return [];
      return [{ id: disk.id, name: disk.id === "root" ? "系统盘 /" : "数据盘 /data",
        total_bytes: nonnegative(disk.total_bytes), used_bytes: nonnegative(disk.used_bytes),
        available_bytes: nonnegative(disk.available_bytes), used_percent: percent(disk.used_percent) }];
    }) : [],
    uptime_seconds: valid ? nonnegative(source?.uptime_seconds) : null,
  };
}

function changePayload(value: unknown) {
  if (!Array.isArray(value)) return [];
  const categorySet = new Set(["release", "service", "job", "host"]);
  const sourceSet = new Set(["observed", "release_marker"]);
  const now = Date.now();
  const seen = new Set<string>();
  return value.slice(0, 300).flatMap(item => {
    const entry = record(item);
    const id = changeIdentifier(entry?.id);
    const at = timestamp(entry?.at);
    const time = at ? Date.parse(at) : 0;
    if (!id || !at || seen.has(id) || time < now - CHANGE_RETENTION_MS || time > now + MAX_CLOCK_SKEW_MS ||
        !categorySet.has(String(entry?.category)) || !sourceSet.has(String(entry?.source))) return [];
    seen.add(id);
    return [{ id, at, category: entry!.category, title: safeText(entry?.title),
      detail: safeText(entry?.detail), source: entry!.source }];
  }).sort((a, b) => b.at.localeCompare(a.at));
}

async function readSnapshot(path: string): Promise<RecordValue> {
  const file = await open(path, "r");
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > MAX_SNAPSHOT_BYTES) throw new Error("snapshot_size");
    // Bound the actual read too. The collector publishes via atomic rename.
    const buffer = Buffer.alloc(MAX_SNAPSHOT_BYTES + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await file.read(buffer, length, buffer.length - length, null);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length > MAX_SNAPSHOT_BYTES) throw new Error("snapshot_size");
    const parsed = record(JSON.parse(buffer.subarray(0, length).toString("utf8")));
    if (!parsed || !timestamp(parsed.generated_at) || !Array.isArray(parsed.services) || !Array.isArray(parsed.jobs)) {
      throw new Error("snapshot_schema");
    }
    return parsed;
  } finally {
    await file.close();
  }
}

export async function GET() {
  const warnings: string[] = [];
  const errors: string[] = [];
  const activeRelease = identifier(process.env.OPS_WEB_RELEASE) || "unknown";
  let snapshot: RecordValue | undefined;
  try {
    snapshot = await readSnapshot(join(process.env.OPS_MONITOR_STATE_DIR || "/data/ops-monitor", "status.json"));
  } catch (error: unknown) {
    const code = record(error)?.code;
    if (code === "ENOENT") warnings.push("尚未接入监控采集快照，服务与任务状态未知。");
    else errors.push("监控采集快照不可读、格式无效或超过 2 MiB，无法确认运行状态。");
  }

  const generatedAt = timestamp(snapshot?.generated_at) || "";
  const age = generatedAt ? Date.now() - Date.parse(generatedAt) : Number.POSITIVE_INFINITY;
  const stale = !!snapshot && (age > MAX_SNAPSHOT_AGE_MS || age < -MAX_CLOCK_SKEW_MS);
  if (stale) warnings.push(age < 0 ? "采集时间超前，请检查服务器时钟；运行状态暂记未知。" : "监控快照已超过 3 分钟未更新，运行状态暂记未知。");
  if (activeRelease === "unknown") warnings.push("未配置当前发布版本，未通过历史目录推测线上版本。");
  warnings.push(...notices(snapshot?.warnings));
  errors.push(...notices(snapshot?.errors));

  const services: Service[] = [];
  const seenServices = new Set<string>();
  for (const item of (Array.isArray(snapshot?.services) ? snapshot.services : []).slice(0, 32)) {
    const source = record(item);
    const id = identifier(source?.id);
    if (!source || !id || seenServices.has(id)) continue;
    seenServices.add(id);
    const status = !stale && serviceStatuses.has(source.status as ServiceStatus) ? source.status as ServiceStatus : "unknown";
    services.push({ id, name: safeText(source.name, id), status,
      note: stale ? "采集快照已失效，当前服务状态未知。" : safeText(source.note, "未提供采集说明。"),
      ...(timestamp(source.at) ? { at: timestamp(source.at) } : {}),
    });
  }
  if (!services.length) services.push({ id: "portal", name: "运营控制台", status: "unknown", note: "仅确认当前监控 API 可响应；入口网关及其他服务健康尚无采集结果。" });

  const sources = new Map<string, RecordValue>();
  for (const item of (Array.isArray(snapshot?.jobs) ? snapshot.jobs : []).slice(0, 32)) {
    const source = record(item);
    const id = identifier(source?.id);
    if (source && id && Object.hasOwn(JOB_NAMES, id) && !sources.has(id)) sources.set(id, source);
  }
  const jobs: Job[] = Object.entries(JOB_NAMES).map(([id, name]) => {
    const source = sources.get(id);
    const status = !stale && source && jobStatuses.has(source.status as JobStatus) ? source.status as JobStatus : "unknown";
    return { id, name, status,
      note: stale ? "采集快照已失效，当前任务结果未知。" : safeText(source?.note, "未采集到业务运行结果，不能据此确认任务成功。"),
      ...(timestamp(source?.at) ? { at: timestamp(source?.at) } : {}),
      ...(source?.reason && !stale ? { reason: safeText(source.reason) } : {}),
    };
  });

  const release = record(snapshot?.release);
  const availableReleases = Array.isArray(release?.available_releases)
    ? [...new Set(release.available_releases.map(identifier).filter((name): name is string => !!name))].slice(0, 6) : [];
  if (identifier(release?.active_release) && activeRelease !== "unknown" && release?.active_release !== activeRelease) {
    warnings.push("监控快照的发布版本与当前控制台不同，请核对采集配置。");
  }
  return Response.json({
    generated_at: generatedAt,
    monitor_dir: snapshot ? "已接入" : "未接入",
    release: { active_release: activeRelease, available_releases: availableReleases },
    services, jobs,
    hardware: hardwarePayload(snapshot?.hardware, stale),
    changes: changePayload(snapshot?.changes),
    warnings: [...new Set(warnings)], errors: [...new Set(errors)],
  }, { headers });
}
