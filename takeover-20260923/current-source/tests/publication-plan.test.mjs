import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, mkdtempSync, writeFileSync, mkdirSync, readdirSync, rmSync, symlinkSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const require = createRequire(import.meta.url);
const source = readFileSync(new URL("../lib/listing/publication-plan.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
}).outputText;
const intent = { platform: "tiktok", storeId: "fixture-store", companySku: "COMPANY-1", listingSku: "PLATFORM-1" };
const form = { title: "Reviewed title", description: "Reviewed description", packageLengthCm: 10, packageWidthCm: 8, packageHeightCm: 5, packageWeightG: 120, price: "12.50", currency: "USD", inventory: "5" };
const imageHash = "a".repeat(64);
function fixture() {
  return {
    schemaVersion: 1, ...intent,
    approval: { status: "approved", reviewedBy: "fixture-reviewer", reviewedAt: new Date(Date.now() - 60000).toISOString(), expiresAt: new Date(Date.now() + 3600000).toISOString() },
    formBindings: { ...form }, officialPayload: { title: "Reviewed title", category_id: "fixture-category", reviewed_private_field: "must-never-enter-receipt" }, assetSha256: [imageHash],
  };
}
function setup(t, plan = fixture()) {
  const dir = mkdtempSync(join(tmpdir(), "publication-plan-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const approvals = join(dir, "approvals");
  const state = join(dir, "state");
  mkdirSync(approvals, { mode: 0o700 });
  mkdirSync(state, { mode: 0o700 });
  if (plan) writeFileSync(join(approvals, "plan.json"), JSON.stringify(plan), { mode: 0o600 });
  const module = { exports: {} };
  runInNewContext(compiled, { require, module, exports: module.exports, process: { env: { OPS_LISTING_APPROVALS_DIR: approvals, OPS_LISTING_STATE_DIR: state } } });
  return { ...module.exports, dir, approvals, state };
}
function payload() {
  return { product: { companySku: intent.companySku, ...form }, assets: [{ name: "fixture.png", size: 10, type: "image/png", role: "main" }], configs: {} };
}
const target = { selected: true, storeId: intent.storeId, listingSku: intent.listingSku, price: form.price, currency: form.currency, inventory: form.inventory };
function receipts(state) {
  return readdirSync(state).filter((name) => name.endsWith(".json")).map((name) => ({ path: join(state, name), data: JSON.parse(readFileSync(join(state, name), "utf8")) }));
}

test("missing approvals, expired/overlong/unreviewed approvals and ambiguous matches fail closed", async (t) => {
  for (const change of [
    null,
    { approval: { ...fixture().approval, expiresAt: new Date(Date.now() - 1000).toISOString() } },
    { approval: { ...fixture().approval, expiresAt: new Date(Date.now() + 8 * 86400000).toISOString() } },
    { approval: { ...fixture().approval, reviewedBy: "" } },
    { approval: { ...fixture().approval, status: "draft" } },
    { officialPayload: {} },
  ]) {
    const system = setup(t, change === null ? null : { ...fixture(), ...change });
    await assert.rejects(system.loadApprovedPlan(intent), (error) => error.code === "needs_approval");
  }
  const system = setup(t);
  writeFileSync(join(system.approvals, "duplicate.json"), JSON.stringify(fixture()));
  await assert.rejects(system.loadApprovedPlan(intent), (error) => error.code === "needs_approval");
});

test("approval symlinks cannot authorize, nor can a plan object supplied directly", async (t) => {
  const system = setup(t, null);
  const file = join(system.dir, "external.json");
  writeFileSync(file, JSON.stringify(fixture()));
  symlinkSync(file, join(system.approvals, "linked.json"));
  await assert.rejects(system.loadApprovedPlan(intent), (error) => error.code === "needs_approval");
  await assert.rejects(system.withPublicationIntent(fixture(), async () => assert.fail("unapproved plan")), (error) => error.code === "needs_approval");
});

test("bindings, store, SKU, all package fields and ordered file hashes must match exactly", async (t) => {
  const system = setup(t);
  const plan = await system.loadApprovedPlan(intent);
  assert.equal(Object.isFrozen(plan.officialPayload), true);
  system.assertPlanMatches(plan, payload(), target, [imageHash]);
  for (const key of ["title", "description", "packageLengthCm", "packageWidthCm", "packageHeightCm", "packageWeightG"]) {
    const changed = payload();
    changed.product[key] = typeof form[key] === "string" ? `${form[key]} ` : form[key] + 1;
    assert.throws(() => system.assertPlanMatches(plan, changed, target, [imageHash]), (error) => error.code === "needs_approval");
  }
  for (const changed of [{ price: "12.5" }, { currency: "EUR" }, { inventory: "05" }, { listingSku: "OTHER" }, { storeId: "OTHER" }, { selected: false }]) {
    assert.throws(() => system.assertPlanMatches(plan, payload(), { ...target, ...changed }, [imageHash]), (error) => error.code === "needs_approval");
  }
  assert.throws(() => system.assertPlanMatches(plan, payload(), target, ["b".repeat(64)]), (error) => error.code === "needs_approval");
});

test("prepared receipt and UUID are durable before callback; verified result persists metadata only", async (t) => {
  const system = setup(t);
  const plan = await system.loadApprovedPlan(intent);
  let key;
  const result = await system.withPublicationIntent(plan, async (context) => {
    const prepared = receipts(system.state)[0].data;
    assert.equal(prepared.status, "prepared");
    key = context.idempotencyKey;
    assert.match(key, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.equal(prepared.idempotencyKey, key);
    await context.record({ stage: "submitting" });
    await context.record({ status: "submitted", remoteId: "12345678901234567890", requestId: "fixture-request", httpStatus: 200 });
    await context.record({ status: "verified", stage: "verified" });
    return "verified-result";
  });
  assert.equal(result, "verified-result");
  const saved = receipts(system.state)[0].data;
  assert.equal(saved.status, "verified");
  assert.equal(saved.idempotencyKey, key);
  assert.equal(saved.remoteId, "12345678901234567890");
  assert.doesNotMatch(JSON.stringify(saved), /Reviewed|must-never-enter-receipt|officialPayload/);
  await assert.rejects(system.withPublicationIntent(plan, async () => assert.fail("duplicate callback")), (error) => error.code === "duplicate_intent");
});

test("a concurrent attempt cannot obtain the same exclusive lock", async (t) => {
  const system = setup(t);
  const plan = await system.loadApprovedPlan(intent);
  let release;
  let started;
  const entered = new Promise((resolve) => { started = resolve; });
  const pending = new Promise((resolve) => { release = resolve; });
  const first = system.withPublicationIntent(plan, async (context) => {
    started(); await pending;
    await context.record({ status: "rejected", stage: "preflight_blocked" });
  });
  await entered;
  await assert.rejects(system.withPublicationIntent(plan, async () => assert.fail("concurrent callback")), (error) => ["duplicate_intent", "intent_locked"].includes(error.code));
  release();
  await first;
});

test("uncertain errors are sanitized and remain blocked even if approval or company SKU changes", async (t) => {
  const system = setup(t);
  const plan = await system.loadApprovedPlan(intent);
  await assert.rejects(system.withPublicationIntent(plan, async () => { throw new Error("private-token-payload"); }), (error) => error.code === "outcome_unknown" && !error.message.includes("private-token"));
  assert.equal(receipts(system.state)[0].data.status, "outcome_unknown");
  const changed = { ...fixture(), companySku: "OTHER-COMPANY", officialPayload: { title: "New plan" } };
  writeFileSync(join(system.approvals, "plan.json"), JSON.stringify(changed));
  const newPlan = await system.loadApprovedPlan({ ...intent, companySku: changed.companySku });
  await assert.rejects(system.withPublicationIntent(newPlan, async () => assert.fail("revised plan bypass")), (error) => error.code === "duplicate_intent");
});

test("explicit rejection survives thrown error and still prevents automatic retry", async (t) => {
  const system = setup(t);
  const plan = await system.loadApprovedPlan(intent);
  await assert.rejects(system.withPublicationIntent(plan, async ({ record }) => {
    await record({ status: "rejected", stage: "preflight_blocked" });
    throw new Error("upstream-private-text");
  }), (error) => error.code === "rejected");
  assert.equal(receipts(system.state)[0].data.status, "rejected");
  await assert.rejects(system.withPublicationIntent(plan, async () => assert.fail("rejection retry")), (error) => error.code === "duplicate_intent");
});

test("a leftover prepared receipt blocks restart and an unknown lock is never removed", async (t) => {
  const system = setup(t);
  const plan = await system.loadApprovedPlan(intent);
  await assert.rejects(system.withPublicationIntent(plan, async () => {}), (error) => error.code === "outcome_unknown");
  const receipt = receipts(system.state)[0];
  writeFileSync(receipt.path, JSON.stringify({ ...receipt.data, status: "prepared" }));
  await assert.rejects(system.withPublicationIntent(plan, async () => assert.fail("crash restart")), (error) => error.code === "duplicate_intent");
  rmSync(receipt.path);
  const lockPath = receipt.path.replace(/\.json$/, ".lock");
  mkdirSync(lockPath);
  writeFileSync(join(lockPath, "unknown-owner"), "fixture");
  await assert.rejects(system.withPublicationIntent(plan, async () => assert.fail("unknown lock")), (error) => error.code === "intent_locked");
  assert.equal(existsSync(join(lockPath, "unknown-owner")), true);
});

test("unapproved metadata and status rollback are rejected without exposing payload in receipts", async (t) => {
  const system = setup(t);
  const plan = await system.loadApprovedPlan(intent);
  await system.withPublicationIntent(plan, async ({ record }) => {
    await assert.rejects(record({ status: "submitted", remoteId: "fixture-id", secret: "never-save" }), (error) => error.code === "invalid_metadata");
    await assert.rejects(record({ status: "submitted" }), (error) => error.code === "invalid_metadata");
    await record({ status: "submitted", remoteId: "fixture-id" });
    await assert.rejects(record({ status: "prepared" }), (error) => error.code === "invalid_transition");
    await assert.rejects(record({ status: "verified", remoteId: "different-id" }), (error) => error.code === "state_conflict");
    await record({ status: "verified" });
  });
  assert.doesNotMatch(JSON.stringify(receipts(system.state)[0].data), /never-save|secret/);
});
