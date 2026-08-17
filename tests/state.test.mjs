import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolatedEnv, makeTempDir, withEnv } from "./helpers.mjs";
import {
  activateJob,
  claimJobTerminal,
  generateJobId,
  listJobs,
  markJobViewed,
  purgeExpiredJobs,
  upsertJob,
  withStateLock,
  writeJobFile
} from "../plugins/dsh/scripts/lib/state.mjs";
import { runTrackedJob } from "../plugins/dsh/scripts/lib/tracked-jobs.mjs";
import { resolveWorkspaceStateDir } from "../plugins/dsh/scripts/lib/paths.mjs";

test("job files are 0600 and state dirs are 0700", async () => {
  const dir = makeTempDir();
  const env = isolatedEnv(dir);
  const cwd = path.join(dir, "ws");
  fs.mkdirSync(cwd);
  await withEnv(env, async () => {
    const id = generateJobId("review");
    const job = { id, status: "running", createdAt: new Date().toISOString() };
    writeJobFile(cwd, id, job, env);
    upsertJob(cwd, job, env);
    const stateDir = resolveWorkspaceStateDir(cwd, env);
    assert.equal(fs.statSync(stateDir).mode & 0o777, 0o700);
    assert.equal(fs.statSync(path.join(stateDir, "jobs", `${id}.json`)).mode & 0o777, 0o600);
  });
});

test("claimJobTerminal only the first writer wins", async () => {
  const dir = makeTempDir();
  const env = isolatedEnv(dir);
  const cwd = path.join(dir, "ws");
  fs.mkdirSync(cwd);
  await withEnv(env, async () => {
    const id = generateJobId("task");
    const job = { id, status: "running", createdAt: new Date().toISOString() };
    writeJobFile(cwd, id, job, env);
    upsertJob(cwd, job, env);
    const first = claimJobTerminal(cwd, id, "completed", {}, env);
    const second = claimJobTerminal(cwd, id, "cancelled", {}, env);
    assert.ok(first);
    assert.equal(second, null);
    assert.equal(listJobs(cwd, env)[0].status, "completed");
  });
});

test("purgeExpiredJobs keeps active and recent jobs", async () => {
  const dir = makeTempDir();
  const env = isolatedEnv(dir);
  const cwd = path.join(dir, "ws");
  fs.mkdirSync(cwd);
  await withEnv(env, async () => {
    const oldId = generateJobId("old");
    const liveId = generateJobId("live");
    const old = {
      id: oldId,
      status: "completed",
      finishedAt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString()
    };
    const live = { id: liveId, status: "running", createdAt: new Date().toISOString() };
    writeJobFile(cwd, oldId, old, env);
    writeJobFile(cwd, liveId, live, env);
    upsertJob(cwd, old, env);
    upsertJob(cwd, live, env);
    const removed = purgeExpiredJobs(cwd, { maxAgeMs: 14 * 24 * 60 * 60 * 1000 }, env);
    assert.deepEqual(removed, [oldId]);
    assert.equal(listJobs(cwd, env).length, 1);
    assert.equal(listJobs(cwd, env)[0].id, liveId);
  });
});

test("markJobViewed works on terminal jobs", async () => {
  const dir = makeTempDir();
  const env = isolatedEnv(dir);
  const cwd = path.join(dir, "ws");
  fs.mkdirSync(cwd);
  await withEnv(env, async () => {
    const id = generateJobId("review");
    const job = { id, status: "completed", createdAt: new Date().toISOString() };
    writeJobFile(cwd, id, job, env);
    upsertJob(cwd, job, env);
    markJobViewed(cwd, id, env);
    assert.equal(listJobs(cwd, env)[0].resultViewed, true);
  });
});

test("activateJob and runTrackedJob refuse to revive a cancelled job", async () => {
  const dir = makeTempDir();
  const env = isolatedEnv(dir);
  const cwd = path.join(dir, "ws");
  fs.mkdirSync(cwd);
  await withEnv(env, async () => {
    const id = generateJobId("task");
    const job = {
      id,
      status: "queued",
      createdAt: new Date().toISOString(),
      workspaceRoot: cwd,
      kind: "task"
    };
    writeJobFile(cwd, id, job, env);
    upsertJob(cwd, job, env);
    assert.equal(claimJobTerminal(cwd, id, "cancelled", {}, env).status, "cancelled");
    assert.equal(activateJob(cwd, id, { phase: "running" }, env), null);
    const execution = await runTrackedJob({ ...job, workspaceRoot: cwd }, async () => ({
      exitStatus: 0,
      payload: { ok: true },
      rendered: "should not run\n",
      summary: "no"
    }));
    assert.equal(execution.payload.cancelled, true);
    assert.equal(listJobs(cwd, env)[0].status, "cancelled");
  });
});

test("withStateLock reclaims a lock from a dead pid", async () => {
  const dir = makeTempDir();
  const env = isolatedEnv(dir);
  const cwd = path.join(dir, "ws");
  fs.mkdirSync(cwd);
  await withEnv(env, async () => {
    const { resolveStateDir } = await import("../plugins/dsh/scripts/lib/state.mjs");
    const lockPath = path.join(resolveStateDir(cwd, env), "state.json.lock");
    fs.mkdirSync(path.dirname(lockPath), { recursive: true });
    fs.writeFileSync(lockPath, JSON.stringify({ pid: 999999, startTime: "not-a-real-start" }));
    const seen = withStateLock(cwd, () => "ok", env);
    assert.equal(seen, "ok");
    assert.equal(fs.existsSync(lockPath), false);
  });
});
