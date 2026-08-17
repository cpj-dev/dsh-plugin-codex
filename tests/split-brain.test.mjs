import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { isolatedEnv, makeTempDir, withEnv } from "./helpers.mjs";
import { generateJobId, listJobs, upsertJob, writeJobFile } from "../plugins/dsh/scripts/lib/state.mjs";
import { REPO_ROOT } from "./helpers.mjs";

const HOOK = path.join(REPO_ROOT, "plugins/dsh/hooks/unread-result-hook.mjs");

test("MCP-created jobs are visible to a hook that has PLUGIN_DATA set", async () => {
  const dir = makeTempDir();
  const env = isolatedEnv(dir);
  const cwd = path.join(dir, "ws");
  fs.mkdirSync(cwd);
  const pluginData = path.join(dir, "plugin-data");
  fs.mkdirSync(pluginData);

  await withEnv({ ...env, PLUGIN_DATA: undefined, PLUGIN_ROOT: undefined }, async () => {
    const id = generateJobId("review");
    const job = {
      id,
      kind: "review",
      status: "completed",
      resultViewed: false,
      createdAt: new Date().toISOString(),
      workspaceRoot: cwd
    };
    writeJobFile(cwd, id, job, env);
    upsertJob(cwd, job, env);
    const seen = listJobs(cwd, env);
    assert.equal(seen[0].id, id);
  });

  const hook = spawnSync(process.execPath, [HOOK], {
    encoding: "utf8",
    input: JSON.stringify({ cwd, session_id: "s1" }),
    env: { ...process.env, ...env, PLUGIN_DATA: pluginData }
  });
  assert.equal(hook.status, 0, hook.stderr);
  assert.match(hook.stdout, /\$dsh:result/);
  assert.equal(fs.existsSync(path.join(pluginData, "jobs")), false);
});

test("purge-runtime only deletes this state-root prefix", async () => {
  const dir = makeTempDir();
  const sharedHome = path.join(dir, "dsh-home");
  const envA = { ...isolatedEnv(path.join(dir, "a")), DSH_HOME: sharedHome };
  const envB = { ...isolatedEnv(path.join(dir, "b")), DSH_HOME: sharedHome };
  fs.mkdirSync(path.join(sharedHome, "profiles"), { recursive: true });
  const { ensurePrivateDir, resolveRuntimeStateRoot, resolveStateRootHash } = await import(
    "../plugins/dsh/scripts/lib/paths.mjs"
  );
  ensurePrivateDir(resolveRuntimeStateRoot(envA));
  ensurePrivateDir(resolveRuntimeStateRoot(envB));
  const hashA = resolveStateRootHash(envA);
  const hashB = resolveStateRootHash(envB);
  const keep = `dsh-codex-${hashB}-keep-0001`;
  const drop = `dsh-codex-${hashA}-drop-0001`;
  fs.mkdirSync(path.join(sharedHome, "profiles", keep));
  fs.mkdirSync(path.join(sharedHome, "profiles", drop));
  fs.writeFileSync(path.join(sharedHome, "profiles", keep, "ok"), "1");
  fs.writeFileSync(path.join(sharedHome, "profiles", drop, "ok"), "1");

  const { commitRuntimeConfig } = await import("../plugins/dsh/scripts/lib/runtime-config.mjs");
  commitRuntimeConfig({ runtimeRef: { executablePath: "/bin/true", profileName: drop } }, envA);

  const result = spawnSync(
    process.execPath,
    [path.join(REPO_ROOT, "plugins/dsh/scripts/dsh-companion.mjs"), "cancel", "--purge-runtime", "--json", "--cwd", dir],
    { encoding: "utf8", env: { ...process.env, ...envA } }
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.existsSync(path.join(sharedHome, "profiles", drop)), false);
  assert.equal(fs.existsSync(path.join(sharedHome, "profiles", keep)), true);
});
