import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { isolatedEnv, makeTempDir } from "./helpers.mjs";
import {
  resolveBrokerSocketPath,
  resolveRuntimeStateRoot,
  resolveWorkspaceStateDir
} from "../plugins/dsh/scripts/lib/paths.mjs";
import { realpathOrSelf, resolveWorkspaceRoot } from "../plugins/dsh/scripts/lib/workspace.mjs";

test("workspace root, subdirectory, and symlink share a state namespace", () => {
  const dir = makeTempDir();
  const repo = path.join(dir, "repo");
  fs.mkdirSync(path.join(repo, "sub"), { recursive: true });
  spawnSync("git", ["init"], { cwd: repo, encoding: "utf8" });
  const env = isolatedEnv(dir);
  const fromRoot = resolveWorkspaceStateDir(repo, env);
  const fromSub = resolveWorkspaceStateDir(path.join(repo, "sub"), env);
  assert.equal(fromRoot, fromSub);
  const link = path.join(dir, "link");
  fs.symlinkSync(repo, link);
  assert.equal(resolveWorkspaceStateDir(link, env), fromRoot);
});

test("state is never written under PLUGIN_DATA", () => {
  const dir = makeTempDir();
  const env = isolatedEnv(dir);
  env.PLUGIN_DATA = path.join(dir, "plugin-data");
  const stateDir = resolveWorkspaceStateDir(dir, env);
  assert.ok(stateDir.startsWith(resolveRuntimeStateRoot(env)));
  assert.ok(!stateDir.startsWith(env.PLUGIN_DATA));
});

test("broker sockets include a state-root prefix", () => {
  const dir = makeTempDir();
  const envA = isolatedEnv(path.join(dir, "a"));
  const envB = isolatedEnv(path.join(dir, "b"));
  const ws = path.join(dir, "ws");
  fs.mkdirSync(ws);
  const a = resolveBrokerSocketPath(ws, envA);
  const b = resolveBrokerSocketPath(ws, envB);
  assert.notEqual(path.basename(a), path.basename(b));
  assert.match(path.basename(a), /^[0-9a-f]{8}-[0-9a-f]{16}\.sock$/);
});

test("resolveWorkspaceRoot falls back to cwd outside git", () => {
  const dir = makeTempDir();
  assert.equal(resolveWorkspaceRoot(dir), realpathOrSelf(dir));
});
