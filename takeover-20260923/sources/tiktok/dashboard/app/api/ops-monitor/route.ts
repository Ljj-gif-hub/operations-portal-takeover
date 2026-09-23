import { readFile, readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";

type JsonValue = string | number | boolean | null | JsonObject | JsonValue[];
type JsonObject = { [k: string]: JsonValue };
type LogStatus = {
  status: "running" | "succeeded" | "failed" | "blocked" | "unknown" | "unreadable";
  at?: string;
  raw?: string;
  reason?: string;
  stale_minutes?: number;
};
type ReleaseInfo = { active_release: string; available_releases: string[] };
type JobInfo = { id: string; name: string; status: LogStatus["status"]; at?: string; reason?: string; note: string };
type MonitorPayload = { generated_at: string; monitor_dir: string; release: ReleaseInfo; services: { id: string; name: string; status: "online" | "offline" | "degraded" | "unknown"; note: string; at?: string }[]; jobs: JobInfo[]; warnings: string[]; errors: string[] };

const headers = {"Cache-Control":"no-store","Content-Type":"application/json; charset=utf-8"};
const DEFAULT_MONITOR_DIR = "/data/projects/operations/state";
const DEFAULT_RELEASE_DIR = "/data/projects/operations/releases";
const PROJECT_NAME = "operations";
const LOG_LINES_TO_READ = 240;
const STALE_THRESHOLD_MINUTES = 1200;

async function readJson<T>(path: string): Promise<T | undefined> {
  try {
    const raw = await readFile(path, "utf8");
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

async function readText(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return undefined;
  }
}

function normalizeLogStatus(value: string): LogStatus["status"] {
  const normalized = value.toLowerCase();
  if (normalized.includes("running")) return "running";
  if (normalized.includes("succeeded")) return "succeeded";
  if (normalized.includes("blocked")) return "blocked";
  if (normalized.includes("failed") || normalized.includes("error")) return "failed";
  return "unknown";
}

function parseLineStatus(line: string): LogStatus | undefined {
  const text = line.trim();
  const startedAt = text.match(/^\[(.+?)\]\s+start\b/);
  if (startedAt) {
    return { status: "running", at: startedAt[1].replace(" ", "T").replace("UTC", "Z"), raw: text };
  }

  const statusByPattern = text.match(/status=([a-z_]+)/i);
  if (statusByPattern) {
    const match = statusByPattern[1].toLowerCase();
    return { status: normalizeLogStatus(match), at: text.match(/^\[(.+?)\]/)?.[1]?.replace(" ", "T").replace("UTC", "Z"), raw: text };
  }

  if (text.startsWith("{") && text.endsWith("}")) {
    try {
      const payload = JSON.parse(text) as JsonObject;
      if (typeof payload?.status === "string") {
        return {
          status: normalizeLogStatus(payload.status),
          at: (typeof payload.finished_at === "string" && payload.finished_at) || (typeof payload.started_at === "string" && payload.started_at),
          reason: typeof payload.reason === "string" ? payload.reason : undefined,
          raw: text,
        };
      }
    } catch {
      return undefined;
    }
  }

  return undefined;
}

async function summarizeTextLog(logPath: string): Promise<LogStatus> {
  const content = await readText(logPath);
  if (!content) return { status: "unreadable", reason: "log_not_found" };
  const lines = content.trim().split("\n").filter(Boolean).slice(-LOG_LINES_TO_READ).reverse();
  for (const line of lines) {
    const parsed = parseLineStatus(line);
    if (!parsed) continue;
    if (!parsed.at) parsed.at = parsed.at || new Date().toISOString();
    if (parsed.status === "running") return parsed;
    if (["succeeded", "blocked", "failed", "unknown"].includes(parsed.status)) return parsed;
  }
  const timestamp = content.match(/\[(.+?)\]/)?.[1]?.replace(" ", "T").replace("UTC", "Z");
  return { status: "unknown", at: timestamp, raw: lines[0], reason: "log_format_unmatched" };
}

function withStaleWarning(input: LogStatus): LogStatus {
  if (!input.at || input.status === "running") return input;
  const at = Date.parse(input.at);
  if (Number.isNaN(at)) return input;
  const minutes = (Date.now() - at) / 60000;
  if (minutes <= STALE_THRESHOLD_MINUTES) return input;
  return { ...input, stale_minutes: Math.round(minutes) };
}

async function latestRelease(releaseDir: string): Promise<string[]> {
  try {
    const items = await readdir(releaseDir, { withFileTypes: true });
    return items
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()
      .reverse()
      .filter((name) => /\d{8}/.test(name))
      .slice(0, 10);
  } catch {
    return [];
  }
}

async function readLogByKey(privateDir: string, keys: string[]): Promise<LogStatus | undefined> {
  try {
    const entries = await readdir(privateDir);
    const match = entries.find((name) => keys.some((key) => name.toLowerCase().includes(key.toLowerCase())) && name.endsWith(".log"));
    if (!match) return undefined;
    return withStaleWarning(await summarizeTextLog(join(privateDir, match)));
  } catch {
    return undefined;
  }
}

function buildServiceStateFromLog(name: string, summary?: LogStatus): {id:string;name:string;status:"online"|"offline"|"degraded"|"unknown";note:string;at?:string} {
  if (!summary || summary.status === "unreadable") return {id:name, name, status: "unknown", note: summary?.reason || "无可用状态文件", at: summary?.at};
  if (summary.status === "running") return {id:name, name, status: "online", note: "服务正在运行", at: summary.at};
  if (summary.status === "succeeded") return {id:name, name, status: "online", note: "最近一次运行成功", at: summary.at};
  if (summary.status === "blocked") return {id:name, name, status: "degraded", note: "上一次有并发阻塞", at: summary.at};
  if (summary.status === "failed") return {id:name, name, status: "degraded", note: "上一次运行失败", at: summary.at};
  return {id:name, name, status: summary.stale_minutes ? "degraded" : "unknown", note: summary.reason || "状态暂不明确", at: summary.at};
}

function buildJobSummary(id: string, displayName: string, state?: LogStatus): JobInfo {
  if (!state) return {id, name: displayName, status: "unknown", note: "未检测到本地日志，可在服务器端确认该任务是否已接入。"};
  if (state.status === "running") return {id, name: displayName, status: "running", at: state.at, reason: state.reason, note: "任务运行中，日志可见但结果待补齐。"};
  if (state.status === "succeeded") return {id, name: displayName, status: "succeeded", at: state.at, reason: state.reason, note: state.stale_minutes ? `已成功（最后成功较早：${state.stale_minutes} 分钟）` : "已成功。"};
  if (state.status === "blocked") return {id, name: displayName, status: "blocked", at: state.at, reason: state.reason, note: "任务被阻塞（常见于重复触发）。"};
  if (state.status === "failed") return {id, name: displayName, status: "failed", at: state.at, reason: state.reason, note: "任务失败，需查看日志文件确认原因。"};
  return {id, name: displayName, status: state.stale_minutes ? "failed" : "unknown", at: state.at, reason: state.reason, note: state.stale_minutes ? `状态超时：${state.stale_minutes} 分钟` : "状态未知。"};
}

export async function GET() {
  const monitorDir = process.env.OPS_MONITOR_STATE_DIR || DEFAULT_MONITOR_DIR;
  const releaseDir = process.env.OPS_RELEASE_DIR || DEFAULT_RELEASE_DIR;
  const monitorPrivateDir = join(monitorDir, "private");
  const warnings:string[] = [];
  const errors:string[] = [];

  const contentSync = await readLogByKey(monitorPrivateDir, ["content-sync"]);
  const shipping = await readLogByKey(monitorPrivateDir, ["shipping", "meli-shipping", "shipping-monitor"]);
  const tacos = await readLogByKey(monitorPrivateDir, ["tacos", "meli-tacos"]);
  const listing = await readLogByKey(monitorPrivateDir, ["listing", "content", "sync"]);
  const jobs = [
    buildJobSummary("content-sync", "内容同步（daily）", contentSync),
    buildJobSummary("shipping-monitor", "包邮监控", shipping),
    buildJobSummary("tacos-daily", "TACOS 日报", tacos),
    buildJobSummary("listing-connector", "上架连接发布链路", listing),
  ];

  const services = [
    { id: "portal", name: "运营控制台", status: "online" as const, note: `网关与前端进程健康（${PROJECT_NAME}）` },
    buildServiceStateFromLog("内容同步调度器", contentSync),
    buildServiceStateFromLog("包邮监控", shipping),
  ];

  if (shipping) services.push(buildServiceStateFromLog("TACOS 监控", tacos));
  if (listing) services.push(buildServiceStateFromLog("自动上架作业", listing));

  const releaseList = await latestRelease(releaseDir);
  const activeRelease = process.env.OPS_WEB_RELEASE || releaseList[0] || "local";
  const releases: ReleaseInfo = { active_release: activeRelease, available_releases: releaseList.slice(0, 6) };
  const releaseMeta = await readJson<JsonObject>(join(monitorDir, "portal-status.json"));
  if (!existsSync(monitorDir)) errors.push("监控状态目录不可读，请确认 OPS_MONITOR_STATE_DIR 挂载。");
  if (releaseList.length === 0) warnings.push("未读取到 release 历史目录，当前显示为本地默认值。");
  if (!releaseMeta && activeRelease === "local") warnings.push("未读取到 release 元数据，生产状态以网关运行上下文为准。");

  const payload: MonitorPayload = {
    generated_at: new Date().toISOString(),
    monitor_dir: monitorDir,
    release: releases,
    services,
    jobs,
    warnings,
    errors,
  };
  return Response.json(payload, { headers });
}
