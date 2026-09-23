import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GET } from "../app/api/ops-monitor/route.ts";

const fixture = (overrides = {}) => ({
  generated_at: new Date().toISOString(),
  release: { active_release: "20260914-test", available_releases: ["20260914-test"] },
  services: [{ id: "portal", name: "运营控制台", status: "online", note: "HTTP 健康检查通过。" }],
  jobs: [{ id: "content-sync", name: "内容同步", status: "succeeded", note: "已读取业务结果。", at: new Date().toISOString() }],
  hardware: { sampled_at: new Date().toISOString(), status: "ok", cpu_percent: 12.5,
    memory: { total_bytes: 1000, used_bytes: 600, available_bytes: 400, used_percent: 60 },
    disks: [{ id: "root", name: "系统盘 /", total_bytes: 1000, used_bytes: 700, available_bytes: 300, used_percent: 70 }],
    cpu_sample: { total: 100, idle: 80 }, boot_id: "private-boot-id" },
  changes: [{ id: "release:20260914-test:published", at: new Date().toISOString(), category: "release",
    title: "发布标记已记录", detail: "20260914-test（文件标记时间）", source: "release_marker" }],
  ...overrides,
});

test("monitor exposes only bounded, current, sanitized collector snapshots", async t => {
  const directory = await mkdtemp(join(tmpdir(), "ops-monitor-fixture-"));
  const originalDirectory = process.env.OPS_MONITOR_STATE_DIR;
  const originalRelease = process.env.OPS_WEB_RELEASE;
  process.env.OPS_MONITOR_STATE_DIR = directory;
  process.env.OPS_WEB_RELEASE = "20260914-test";
  const save = snapshot => writeFile(join(directory, "status.json"), JSON.stringify(snapshot));
  const get = async () => {
    const response = await GET();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    return response.json();
  };
  try {
    await t.test("missing snapshot is unknown, not fabricated healthy", async () => {
      const result = await get();
      assert.equal(result.monitor_dir, "未接入");
      assert.equal(result.generated_at, "");
      assert.ok(result.services.every(item => item.status === "unknown"));
      assert.ok(result.jobs.every(item => item.status === "unknown"));
      assert.match(result.warnings.join(" "), /尚未接入/);
      assert.equal(result.release.active_release, "20260914-test");
    });

    await t.test("fresh success is reported only for its exact collected job", async () => {
      await save(fixture());
      const result = await get();
      assert.equal(result.services[0].status, "online");
      assert.equal(result.jobs.find(item => item.id === "content-sync").status, "succeeded");
      assert.equal(result.jobs.find(item => item.id === "listing-connector").status, "unknown");
      assert.equal(result.monitor_dir, "已接入");
      assert.equal(result.hardware.cpu_percent, 12.5);
      assert.equal(result.hardware.disks[0].name, "系统盘 /");
      assert.equal(result.changes.length, 1);
      assert.doesNotMatch(JSON.stringify(result), /private-boot-id|cpu_sample/);
    });

    await t.test("old or future success and running states are unknown", async () => {
      for (const age of [181_000, -61_000]) {
        await save(fixture({ generated_at: new Date(Date.now() - age).toISOString(), jobs: [{ id: "content-sync", status: "running" }] }));
        const result = await get();
        assert.ok(result.services.every(item => item.status === "unknown"));
        assert.ok(result.jobs.every(item => item.status === "unknown"));
        assert.ok(result.warnings.length > 0);
      }
    });

    await t.test("unknown sensitive fields, raw logs and filesystem paths never escape", async () => {
      await save(fixture({
        raw: "raw-secret-marker", token: "secret-marker", monitor_dir: "/data/private",
        release: { active_release: "20260915-not-active", available_releases: ["/data/private", "20260914-test"], secret: "secret-marker" },
        services: [{ id: "portal", name: "运营控制台", status: "online", note: "来源 /data/private/status.json", raw: "raw-secret-marker", cookie: "secret-marker" }],
        jobs: [{ id: "content-sync", status: "succeeded", note: "token=secret-marker", raw: "raw-secret-marker", password: "secret-marker" }, { id: "unexpected", status: "succeeded" }],
      }));
      const result = await get();
      const serialized = JSON.stringify(result);
      assert.doesNotMatch(serialized, /secret-marker|raw-secret-marker|\/data\/private/);
      assert.equal(result.release.active_release, "20260914-test");
      assert.deepEqual(result.release.available_releases, ["20260914-test"]);
      assert.ok(!result.jobs.some(item => item.id === "unexpected"));
      assert.match(result.warnings.join(" "), /发布版本.*不同/);
    });

    await t.test("hardware freshness and change log retention fail closed", async () => {
      const old = new Date(Date.now() - 31 * 86400_000).toISOString();
      await save(fixture({ hardware: { ...fixture().hardware, sampled_at: new Date(Date.now() - 50_000).toISOString(), token: "secret-marker" },
        changes: [
          { id: "old", at: old, category: "release", title: "旧变更", source: "observed" },
          { id: "fresh", at: new Date().toISOString(), category: "service", title: "token=secret-marker", detail: "来源 /data/private", source: "observed", raw: "secret-marker" },
          { id: "unknown", at: new Date().toISOString(), category: "other", title: "不应出现", source: "observed" },
        ] }));
      const result = await get();
      assert.equal(result.hardware.status, "unknown");
      assert.equal(result.hardware.memory, null);
      assert.equal(result.changes.length, 1);
      assert.doesNotMatch(JSON.stringify(result), /secret-marker|\/data\/private|旧变更|不应出现/);
    });

    await t.test("malformed or oversized snapshots cannot look healthy", async () => {
      for (const content of ["{invalid", JSON.stringify(fixture({ generated_at: "invalid" })), " ".repeat(2 * 1024 * 1024 + 1)]) {
        await writeFile(join(directory, "status.json"), content);
        const result = await get();
        assert.ok(result.errors.length > 0);
        assert.ok(result.jobs.every(item => item.status === "unknown"));
        assert.ok(result.services.every(item => item.status === "unknown"));
      }
    });
  } finally {
    if (originalDirectory === undefined) delete process.env.OPS_MONITOR_STATE_DIR;
    else process.env.OPS_MONITOR_STATE_DIR = originalDirectory;
    if (originalRelease === undefined) delete process.env.OPS_WEB_RELEASE;
    else process.env.OPS_WEB_RELEASE = originalRelease;
    await rm(directory, { recursive: true, force: true });
  }
});
