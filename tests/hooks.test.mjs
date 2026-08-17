import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { makeTempDir, REPO_ROOT } from "./helpers.mjs";

const HOOK = path.join(REPO_ROOT, "plugins/dsh/hooks/session-start.mjs");

test("session-start refuses a traversing session id", () => {
  const dir = makeTempDir();
  const pluginData = path.join(dir, "plugin-data");
  fs.mkdirSync(pluginData);
  const result = spawnSync(process.execPath, [HOOK], {
    encoding: "utf8",
    input: JSON.stringify({ session_id: "../escape", cwd: dir }),
    env: { ...process.env, PLUGIN_DATA: pluginData }
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.existsSync(path.join(dir, "escape.json")), false);
  assert.equal(fs.existsSync(path.join(pluginData, "sessions", "../escape.json")), false);
  const sessions = path.join(pluginData, "sessions");
  assert.equal(fs.existsSync(sessions) ? fs.readdirSync(sessions).length : 0, 0);
});

test("session-start writes a sanitized session file", () => {
  const dir = makeTempDir();
  const pluginData = path.join(dir, "plugin-data");
  fs.mkdirSync(pluginData);
  const result = spawnSync(process.execPath, [HOOK], {
    encoding: "utf8",
    input: JSON.stringify({ session_id: "abc-123", cwd: dir }),
    env: { ...process.env, PLUGIN_DATA: pluginData }
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.existsSync(path.join(pluginData, "sessions", "abc-123.json")), true);
});
