import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { parseArgs } from "../plugins/dsh/scripts/lib/args.mjs";
import { isolatedEnv, initGitRepo, makeTempDir, runCompanion, writeExecutable } from "./helpers.mjs";
import { commitRuntimeConfig } from "../plugins/dsh/scripts/lib/runtime-config.mjs";
import { generateJobId, upsertJob, writeJobFile } from "../plugins/dsh/scripts/lib/state.mjs";

function commitFake(env, wrapper) {
  commitRuntimeConfig(
    {
      runtimeRef: {
        executablePath: wrapper,
        installId: "i",
        profileName: "dsh-codex-test",
        sdkProfileVersion: "npm:0.1.0-rc.6",
        profileDigest: "x",
        source: "npm"
      }
    },
    env
  );
}

test("review refuses an empty working tree before launching dsh", () => {
  const dir = makeTempDir();
  const env = isolatedEnv(dir);
  const repo = initGitRepo(path.join(dir, "repo"));
  fs.writeFileSync(path.join(repo, "a.txt"), "a\n");
  spawnSync("git", ["add", "a.txt"], { cwd: repo });
  spawnSync("git", ["commit", "-m", "init"], { cwd: repo });
  const wrapper = writeExecutable(path.join(dir, "dsh"), "#!/bin/sh\necho should-not-run\n");
  env.DEEPSEEK_API_KEY = "k";
  commitFake(env, wrapper);
  const result = runCompanion(["review", "--cwd", repo, "--scope", "working-tree", "--json"], env);
  assert.notEqual(result.status, 0);
  assert.match(`${result.stderr}\n${result.stdout}`, /Nothing to review/);
});

test("import without --source fails", () => {
  const dir = makeTempDir();
  const env = isolatedEnv(dir);
  const result = runCompanion(["import", "--cwd", dir], env);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /--source/);
});

test("cancel of a finished job is refused", () => {
  const dir = makeTempDir();
  const env = isolatedEnv(dir);
  const cwd = path.join(dir, "ws");
  fs.mkdirSync(cwd);
  const id = generateJobId("review");
  const job = { id, status: "completed", createdAt: new Date().toISOString(), kind: "review", kindLabel: "Review" };
  process.env.DSH_CODEX_PLUGIN_STATE = env.DSH_CODEX_PLUGIN_STATE;
  process.env.DSH_HOME = env.DSH_HOME;
  writeJobFile(cwd, id, job, env);
  upsertJob(cwd, job, env);
  const result = runCompanion(["cancel", id, "--cwd", cwd, "--json"], env);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /already finished/);
  delete process.env.DSH_CODEX_PLUGIN_STATE;
  delete process.env.DSH_HOME;
});

test("check ignores ambient DSH_BINARY once runtimeRef is committed", () => {
  const dir = makeTempDir();
  const env = isolatedEnv(dir);
  const committed = writeExecutable(path.join(dir, "committed"), "#!/bin/sh\necho 0.1.0-rc.6\n");
  const ambient = writeExecutable(path.join(dir, "ambient"), "#!/bin/sh\necho ambient-should-not-win\n");
  commitFake(env, committed);
  env.DSH_BINARY = ambient;
  env.DEEPSEEK_API_KEY = "k";
  const result = runCompanion(["check", "--json", "--cwd", dir], env);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.match(report.dsh.detail, /0\.1\.0-rc\.6|ok/);
  assert.ok(report.ambientBinary);
  assert.match(report.ambientBinary.detail, /differs from committed/);
});

test("status --mine without a session id errors", () => {
  const dir = makeTempDir();
  const env = isolatedEnv(dir);
  env.DSH_CODEX_SESSION_ID = "";
  const result = runCompanion(["status", "--mine", "--json", "--cwd", dir], env);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /--mine needs an owner session id/);
});

test("run treats a dashed unknown token as prompt text", () => {
  const parsed = parseArgs(["-frobnicate", "the", "bug"], {
    booleanOptions: ["write"],
    unknownMode: "positional"
  });
  assert.deepEqual(parsed.positionals, ["-frobnicate", "the", "bug"]);
});

test("run --wait is a boolean and does not join the prompt", () => {
  const parsed = parseArgs(["--wait", "--background", "do the work"], {
    booleanOptions: ["json", "background", "write", "session", "resume", "resume-last", "fresh", "wait"],
    unknownMode: "positional"
  });
  assert.equal(parsed.options.wait, true);
  assert.equal(parsed.options.background, true);
  assert.deepEqual(parsed.positionals, ["do the work"]);
});

test("run --fresh ignores --session", () => {
  const dir = makeTempDir();
  const env = isolatedEnv(dir);
  const committed = writeExecutable(path.join(dir, "committed"), "#!/bin/sh\necho fresh-one-shot\n");
  commitFake(env, committed);
  env.DEEPSEEK_API_KEY = "k";
  const result = runCompanion(
    ["run", "--fresh", "--session", "--json", "--cwd", dir, "--timeout-ms", "1000", "hello from fresh"],
    env
  );
  assert.match(result.stderr, /--fresh forces a one-shot/);
  assert.doesNotMatch(result.stderr, /No live broker|recorded session is gone|No resumable/);
});

test("invalid --timeout-ms is rejected", () => {
  const dir = makeTempDir();
  const env = isolatedEnv(dir);
  const result = runCompanion(["run", "x", "--session", "--timeout-ms", "abc", "--cwd", dir], env);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /timeout-ms/);
});

test("invalid DSH_CODEX_MODE fails ready and multiTurnReady", () => {
  const dir = makeTempDir();
  const env = isolatedEnv(dir);
  const committed = writeExecutable(path.join(dir, "committed"), "#!/bin/sh\necho 0.1.0-rc.6\n");
  commitFake(env, committed);
  env.DEEPSEEK_API_KEY = "k";
  env.DSH_CODEX_MODE = "yolo";
  const result = runCompanion(["check", "--json", "--cwd", dir], env);
  const report = JSON.parse(result.stdout);
  assert.equal(report.ready, false);
  assert.equal(report.multiTurnReady, false);
  assert.equal(report.mode.ok, false);
});
