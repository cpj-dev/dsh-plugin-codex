import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { REPO_ROOT } from "./helpers.mjs";

test("package.json and plugin.json share a version", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));
  const plugin = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, "plugins/dsh/.codex-plugin/plugin.json"), "utf8")
  );
  assert.equal(pkg.version, plugin.version);
});

test("marketplace entry has no version field", () => {
  const market = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, ".agents/plugins/marketplace.json"), "utf8"));
  assert.equal(market.plugins[0].version, undefined);
});

test("version sync script exits 0", () => {
  const result = spawnSync(process.execPath, [path.join(REPO_ROOT, "scripts/check-version-sync.mjs")], {
    encoding: "utf8"
  });
  assert.equal(result.status, 0, result.stderr);
});
