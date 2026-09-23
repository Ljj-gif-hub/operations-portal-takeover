import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, rename, rmdir } from "node:fs/promises";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import type { ListingPayload, TargetConfig } from "./types";

export type PublicationIntent = {
  platform: "tiktok" | "shein";
  storeId: string;
  companySku: string;
  listingSku: string;
};

export type ApprovedPublicationPlan = PublicationIntent & {
  schemaVersion: 1;
  approval: { status: "approved"; reviewedBy: string; reviewedAt: string; expiresAt: string };
  formBindings: {
    title: string; description: string;
    packageLengthCm: number; packageWidthCm: number; packageHeightCm: number; packageWeightG: number;
    price: string; currency: string; inventory: string;
  };
  officialPayload: Record<string, unknown>;
  assetSha256: string[];
};

// Direct submission records the user's current form, without impersonating an admin review.
export type DirectSubmissionPlan = PublicationIntent & {
  schemaVersion: 2;
  submission: { mode: "direct"; confirmedAt: string };
  formBindings: ApprovedPublicationPlan["formBindings"];
  officialPayload: Record<string, unknown>;
  assetSha256: string[];
};
export type ExecutablePublicationPlan = ApprovedPublicationPlan | DirectSubmissionPlan;
const submittedPlans = new WeakSet<object>();

export function createSubmissionPlan(intent: PublicationIntent, payload: ListingPayload, target: TargetConfig, assetHashes: string[]): DirectSubmissionPlan {
  if (process.env.OPS_LISTING_MODE !== "direct") throw new PublicationPlanError("mode_unavailable", "服务器未启用直接上架。", 503);
  if (!target.selected || intent.storeId !== target.storeId || intent.listingSku !== target.listingSku || intent.companySku !== payload.product.companySku ||
      !["tiktok", "shein"].includes(intent.platform) || !assetHashes.length || assetHashes.length !== payload.assets.length ||
      !assetHashes.every(value => /^[a-f0-9]{64}$/.test(value))) throw new PublicationPlanError("invalid_submission", "提交资料或图片摘要不完整。", 400);
  const product = payload.product;
  const formBindings = {
    title: product.title, description: product.description,
    packageLengthCm: product.packageLengthCm!, packageWidthCm: product.packageWidthCm!,
    packageHeightCm: product.packageHeightCm!, packageWeightG: product.packageWeightG!,
    price: target.price, currency: target.currency, inventory: target.inventory,
  };
  if (![formBindings.title, formBindings.description, intent.storeId, intent.companySku, intent.listingSku].every(value => typeof value === "string" && value.trim()) ||
      ![formBindings.packageLengthCm, formBindings.packageWidthCm, formBindings.packageHeightCm, formBindings.packageWeightG].every(value => typeof value === "number" && Number.isFinite(value) && value > 0) ||
      !/^\d+(?:\.\d{1,2})?$/.test(formBindings.price) || !(Number(formBindings.price) > 0) || !Number.isFinite(Number(formBindings.price)) ||
      !/^\d+$/.test(formBindings.inventory) || !Number.isSafeInteger(Number(formBindings.inventory)) || formBindings.currency !== "USD") {
    throw new PublicationPlanError("invalid_submission", "售价、库存或包装资料不完整。", 400);
  }
  const plan: DirectSubmissionPlan = freeze({ ...intent, schemaVersion: 2, submission: { mode: "direct", confirmedAt: new Date().toISOString() },
    formBindings, officialPayload: {}, assetSha256: [...assetHashes] });
  submittedPlans.add(plan);
  return plan;
}

export type PublicationStatus = "prepared" | "submitted" | "verified" | "rejected" | "outcome_unknown";
export type PublicationRecordUpdate = {
  status?: PublicationStatus;
  stage?: string;
  remoteId?: string;
  requestId?: string;
  httpStatus?: number;
};
export type PublicationContext = {
  idempotencyKey: string;
  record: (update: PublicationRecordUpdate) => Promise<void>;
};

export class PublicationPlanError extends Error {
  constructor(public code: string, message: string, public status = 409) {
    super(message);
    this.name = "PublicationPlanError";
  }
}

const loadedPlans = new WeakSet<object>();
const MAX_JSON_BYTES = 1024 * 1024;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}
function object(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function failApproval(): never {
  throw new PublicationPlanError("needs_approval", "未找到此店铺和 SKU 的有效审核计划，或标题、售价、库存、包装、图片与计划不一致。请管理员核对审核计划；重复预检不会自动批准。", 403);
}
function freeze<T>(value: T): T {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}
function sameIntent(plan: PublicationIntent, intent: PublicationIntent): boolean {
  return ["platform", "storeId", "companySku", "listingSku"].every((key) =>
    plan[key as keyof PublicationIntent] === intent[key as keyof PublicationIntent]);
}
function validPlan(value: unknown): value is ApprovedPublicationPlan {
  if (!object(value) || value.schemaVersion !== 1 || !["tiktok", "shein"].includes(String(value.platform))) return false;
  if (![value.storeId, value.companySku, value.listingSku].every((v) => typeof v === "string" && v.trim().length > 0 && v.length <= 128)) return false;
  const approval = value.approval;
  if (!object(approval) || approval.status !== "approved" || typeof approval.reviewedBy !== "string" || !approval.reviewedBy.trim()) return false;
  if (typeof approval.reviewedAt !== "string" || typeof approval.expiresAt !== "string") return false;
  if (![approval.reviewedAt, approval.expiresAt].every((v) => /T.*(?:Z|[+-]\d{2}:\d{2})$/.test(v))) return false;
  const reviewed = Date.parse(approval.reviewedAt);
  const expires = Date.parse(approval.expiresAt);
  const now = Date.now();
  if (!Number.isFinite(reviewed) || !Number.isFinite(expires) || reviewed > now || expires <= now || expires <= reviewed || expires - reviewed > WEEK_MS) return false;
  const form = value.formBindings;
  if (!object(form) || ![form.title, form.description, form.price, form.currency, form.inventory].every((v) => typeof v === "string" && v.trim())) return false;
  if (![form.packageLengthCm, form.packageWidthCm, form.packageHeightCm, form.packageWeightG].every((v) => typeof v === "number" && Number.isFinite(v) && v > 0)) return false;
  if (!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(String(form.price)) || !Number.isFinite(Number(form.price)) || Number(form.price) <= 0) return false;
  if (!/^(?:0|[1-9]\d*)$/.test(String(form.inventory)) || !Number.isSafeInteger(Number(form.inventory))) return false;
  if (!/^[A-Z]{3}$/.test(String(form.currency))) return false;
  if (!object(value.officialPayload) || Object.keys(value.officialPayload).length === 0) return false;
  return Array.isArray(value.assetSha256) && value.assetSha256.length > 0 && value.assetSha256.length <= 30
    && value.assetSha256.every((v) => typeof v === "string" && /^[a-f0-9]{64}$/.test(v));
}

async function readRegularJson(filename: string): Promise<unknown> {
  const handle = await open(filename, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > MAX_JSON_BYTES) throw new Error("invalid file");
    return JSON.parse(await handle.readFile("utf8"));
  } finally { await handle.close(); }
}

export async function loadApprovedPlan(intent: PublicationIntent): Promise<ApprovedPublicationPlan> {
  const directory = process.env.OPS_LISTING_APPROVALS_DIR?.trim();
  if (!directory) failApproval();
  try {
    const stat = await lstat(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) failApproval();
    const names = (await readdir(directory)).filter((name) => name.endsWith(".json")).sort();
    if (names.length > 1000) failApproval();
    const matches: ApprovedPublicationPlan[] = [];
    for (const name of names) {
      let candidate: unknown;
      try { candidate = await readRegularJson(join(directory, name)); }
      catch { continue; } // Nonregular, symlink, malformed and oversized files cannot approve anything.
      if (validPlan(candidate) && sameIntent(candidate, intent)) matches.push(candidate);
    }
    if (matches.length !== 1) failApproval();
    const plan = freeze(matches[0]);
    loadedPlans.add(plan);
    return plan;
  } catch (error) {
    if (error instanceof PublicationPlanError) throw error;
    failApproval();
  }
}

export function assertPlanMatches(plan: ApprovedPublicationPlan, payload: ListingPayload, target: TargetConfig, assetHashes: string[]): void {
  if (!loadedPlans.has(plan) || !validPlan(plan)) failApproval();
  const product = payload.product;
  if (!target.selected || target.storeId !== plan.storeId || target.listingSku !== plan.listingSku || product.companySku !== plan.companySku) failApproval();
  const actual = {
    title: product.title, description: product.description,
    packageLengthCm: product.packageLengthCm, packageWidthCm: product.packageWidthCm,
    packageHeightCm: product.packageHeightCm, packageWeightG: product.packageWeightG,
    price: target.price, currency: target.currency, inventory: target.inventory,
  };
  if (payload.assets.length !== assetHashes.length || canonical(actual) !== canonical(plan.formBindings) || canonical(assetHashes) !== canonical(plan.assetSha256)) failApproval();
}

type Receipt = PublicationIntent & {
  schemaVersion: 1; receiptId: string; planHash: string; idempotencyKey: string; executionMode?: "direct";
  status: PublicationStatus; createdAt: string; updatedAt: string;
  stage?: string; remoteId?: string; requestId?: string; httpStatus?: number;
};
const knownStatuses: PublicationStatus[] = ["prepared", "submitted", "verified", "rejected", "outcome_unknown"];
function validateUpdate(value: PublicationRecordUpdate, current: PublicationStatus): void {
  if (!object(value) || Object.keys(value).some((key) => !["status", "stage", "remoteId", "requestId", "httpStatus"].includes(key))) {
    throw new PublicationPlanError("invalid_metadata", "发布回执仅允许指定的状态元数据。", 400);
  }
  if (value.status !== undefined && !knownStatuses.includes(value.status)) throw new PublicationPlanError("invalid_metadata", "发布回执状态无效。", 400);
  if (value.stage !== undefined && (typeof value.stage !== "string" || !/^[a-z][a-z0-9_]{0,63}$/.test(value.stage))) throw new PublicationPlanError("invalid_metadata", "发布阶段格式无效。", 400);
  for (const id of [value.remoteId, value.requestId]) {
    if (id !== undefined && (typeof id !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(id))) throw new PublicationPlanError("invalid_metadata", "平台回执编号格式无效。", 400);
  }
  if (value.httpStatus !== undefined && (!Number.isInteger(value.httpStatus) || value.httpStatus < 100 || value.httpStatus > 599)) throw new PublicationPlanError("invalid_metadata", "HTTP 回执状态无效。", 400);
  const next = value.status || current;
  if ((["verified", "rejected", "outcome_unknown"].includes(current) && next !== current)
    || (current === "submitted" && ["prepared", "rejected"].includes(next))) {
    throw new PublicationPlanError("invalid_transition", "发布回执不能回退或重新开始。", 409);
  }
}

async function durableWrite(filename: string, receipt: Receipt): Promise<void> {
  const handle = await open(filename, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try { await handle.writeFile(JSON.stringify(receipt)); await handle.sync(); }
  finally { await handle.close(); }
}
async function syncDirectory(directory: string): Promise<void> {
  const handle = await open(directory, constants.O_RDONLY);
  try { await handle.sync(); } finally { await handle.close(); }
}

export async function withPublicationIntent<T>(plan: ExecutablePublicationPlan, callback: (context: PublicationContext) => Promise<T>): Promise<T> {
  if (plan.schemaVersion === 2 ? !submittedPlans.has(plan) : !loadedPlans.has(plan) || !validPlan(plan)) failApproval();
  const directory = process.env.OPS_LISTING_STATE_DIR?.trim();
  if (!directory) throw new PublicationPlanError("state_unavailable", "发布持久化目录未配置，已阻止提交。", 503);
  try {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const stat = await lstat(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("invalid state directory");
  } catch { throw new PublicationPlanError("state_unavailable", "发布持久化目录不可用，已阻止提交。", 503); }
  // Company SKU and plan revisions cannot bypass a previous claim for a shop's listing SKU.
  const identity = hash(canonical({ platform: plan.platform, storeId: plan.storeId, listingSku: plan.listingSku }));
  const receiptPath = join(directory, `${identity}.json`);
  const lockPath = join(directory, `${identity}.lock`);
  let retryableReceipt: Record<string, unknown> | undefined;
  try {
    await lstat(receiptPath);
    const previous = await readRegularJson(receiptPath);
    if (plan.schemaVersion === 2 && object(previous) && previous.executionMode === "direct" && previous.status === "rejected" &&
        ["preparation_failed", "create_rejected"].includes(String(previous.stage))) retryableReceipt = previous;
    else throw new PublicationPlanError("duplicate_intent", "该店铺 SKU 已有发布意图或回执；必须先回读并人工核实，禁止自动重试。", 409);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      if (error instanceof PublicationPlanError) throw error;
      throw new PublicationPlanError("state_unavailable", "发布回执状态不可读取，已阻止提交。", 503);
    }
  }
  let lockStat: Awaited<ReturnType<typeof lstat>>;
  try { await mkdir(lockPath, { mode: 0o700 }); lockStat = await lstat(lockPath); }
  catch { throw new PublicationPlanError("intent_locked", "该店铺 SKU 存在执行锁，需要核实状态后才能处理。", 409); }
  const now = new Date().toISOString();
  const planHash = hash(canonical(plan));
  let receipt: Receipt = {
    schemaVersion: 1, ...(plan.schemaVersion === 2 ? {executionMode: "direct" as const} : {}), platform: plan.platform, storeId: plan.storeId,
    companySku: plan.companySku, listingSku: plan.listingSku,
    receiptId: randomUUID(), planHash, idempotencyKey: randomUUID(),
    status: "prepared", createdAt: now, updatedAt: now,
  };
  let prepared = false;
  let active = true;
  let writes = Promise.resolve();
  const record = (update: PublicationRecordUpdate): Promise<void> => {
    const task = writes.then(async () => {
      if (!active) throw new PublicationPlanError("intent_closed", "发布回执操作已关闭。", 409);
      validateUpdate(update, receipt.status);
      if (receipt.remoteId && update.remoteId && receipt.remoteId !== update.remoteId) {
        throw new PublicationPlanError("state_conflict", "平台商品编号与已有回执不一致。", 409);
      }
      if (["submitted", "verified"].includes(update.status || "") && !(update.remoteId || receipt.remoteId)) {
        throw new PublicationPlanError("invalid_metadata", "已提交或已核验状态必须附带平台商品编号。", 400);
      }
      const current = await readRegularJson(receiptPath);
      if (!object(current) || current.receiptId !== receipt.receiptId || canonical(current) !== canonical(receipt)) {
        throw new PublicationPlanError("state_conflict", "发布回执被其他操作变更，已停止继续执行。", 409);
      }
      const cleanUpdate = Object.fromEntries(Object.entries(update).filter(([, value]) => value !== undefined));
      const next: Receipt = { ...receipt, ...cleanUpdate, updatedAt: new Date().toISOString() };
      const temporary = join(directory, `${identity}.${randomUUID()}.tmp`);
      await durableWrite(temporary, next);
      await rename(temporary, receiptPath);
      await syncDirectory(directory);
      receipt = next;
    });
    // Keep an unsuccessful record from poisoning the queue used to persist outcome_unknown.
    writes = task.catch(() => {});
    return task;
  };
  try {
    if (retryableReceipt) {
      // Only definite failures can retry; keep the old receipt for audit and
      // recheck after acquiring the lock. Submitted/uncertain attempts never retry.
      const current = await readRegularJson(receiptPath);
      if (canonical(current) !== canonical(retryableReceipt)) throw new PublicationPlanError("state_conflict", "回执已变更，请刷新后核对。", 409);
      const archive = join(directory, "rejected-attempts");
      await mkdir(archive, { mode: 0o700, recursive: true });
      const stat = await lstat(archive);
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("invalid archive");
      await rename(receiptPath, join(archive, `${identity}.${randomUUID()}.json`));
      await syncDirectory(archive);
      await syncDirectory(directory);
    }
    await durableWrite(receiptPath, receipt);
    await syncDirectory(directory);
    prepared = true;
    let result: T;
    try {
      result = await callback({ idempotencyKey: receipt.idempotencyKey, record });
      await writes;
      if (receipt.status === "prepared") {
        await record({ status: "outcome_unknown", stage: "outcome_unknown" });
      }
      if (receipt.status === "outcome_unknown") {
        throw new PublicationPlanError("outcome_unknown", "发布流程未留下确定结果，必须回读核实后再处理。", 409);
      }
    } catch (error) {
      await writes;
      if (!["verified", "rejected", "outcome_unknown"].includes(receipt.status)) {
        try { await record({ status: "outcome_unknown", stage: "outcome_unknown" }); } catch { /* The prepared receipt still blocks retries. */ }
      }
      if (error instanceof PublicationPlanError) throw error;
      throw new PublicationPlanError(receipt.status === "rejected" ? "rejected" : "outcome_unknown", "发布流程未完成；已保留回执，需回读核实后再处理。", 409);
    }
    return result;
  } catch (error) {
    if (error instanceof PublicationPlanError) throw error;
    throw new PublicationPlanError("state_unavailable", "发布状态无法安全持久化，已停止操作。", 503);
  } finally {
    active = false;
    // Release only our still-empty lock; any uncertain/unfamiliar lock is retained.
    if (prepared) {
      try {
        const stat = await lstat(lockPath);
        if (stat.isDirectory() && stat.dev === lockStat.dev && stat.ino === lockStat.ino) await rmdir(lockPath);
      } catch { /* Never remove an unknown lock or its contents. */ }
    }
  }
}
