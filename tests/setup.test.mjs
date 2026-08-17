import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { COMPANION, isolatedEnv, makeTempDir, writeExecutable } from "./helpers.mjs";
import {
  HARNESS_CLI_PACKAGE,
  HARNESS_NPM_VERSION,
  HARNESS_SDK_JSONRPC_PACKAGE,
  selectHarnessNode
} from "../plugins/dsh/scripts/lib/dsh.mjs";

const HARNESS_NODE_OK = Boolean(selectHarnessNode());


const FAKE_BIN_SOURCE = `#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
const argv = process.argv.slice(2);
const dshHome = process.env.DSH_HOME;
if (argv.includes("--version")) { console.log("${HARNESS_NPM_VERSION}"); process.exit(0); }
if (argv[0] === "plugin") {
  fs.mkdirSync(dshHome, { recursive: true });
  fs.appendFileSync(path.join(dshHome, "plugin-add.log"), JSON.stringify(argv) + "\\n");
  if (process.env.DSH_FAIL_PLUGIN_ADD) {
    process.stderr.write("simulated plugin add failure\\n");
    process.exit(1);
  }
  const profile = argv[argv.indexOf("--profile") + 1];
  const dir = path.join(dshHome, "profiles", profile);
  fs.mkdirSync(dir, { recursive: true });
  const patchFile = path.join(dir, "cordis.patch.yml");
  if (!fs.existsSync(patchFile)) {
    fs.writeFileSync(patchFile, "# Your patch layer for this dsh profile.\\n[]\\n");
  }
  process.exit(0);
}
if (argv.includes("--dump-config")) {
  const profile = argv[argv.indexOf("--profile") + 1];
  const dir = path.join(dshHome, "profiles", profile);
  if (!fs.existsSync(dir)) { process.stderr.write("unknown profile " + profile + "\\n"); process.exit(1); }
  try { process.stdout.write(fs.readFileSync(path.join(dir, "cordis.patch.yml"), "utf8")); } catch { process.stdout.write("[]\\n"); }
  process.exit(0);
}
if (argv.includes("--profile") && argv.includes("headless")) {
  console.log("fake-headless: " + argv.at(-1));
  process.exit(0);
}
process.exit(0);
`;

function writeFakeCheckout(dir) {
  const cliDir = path.join(dir, "apps", "cli");
  fs.mkdirSync(path.join(cliDir, "lib"), { recursive: true });
  fs.writeFileSync(
    path.join(cliDir, "package.json"),
    JSON.stringify({ name: HARNESS_CLI_PACKAGE, version: HARNESS_NPM_VERSION, type: "module" })
  );
  fs.writeFileSync(path.join(cliDir, "lib", "bin.js"), FAKE_BIN_SOURCE, { mode: 0o755 });
  fs.mkdirSync(path.join(dir, "packages", "sdk", "server"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, "packages", "sdk", "server", "package.json"),
    JSON.stringify({ name: HARNESS_SDK_JSONRPC_PACKAGE })
  );
  fs.mkdirSync(path.join(dir, "node_modules"));
  spawnSync("git", ["init"], { cwd: dir });
  spawnSync("git", ["config", "user.email", "t@example.com"], { cwd: dir });
  spawnSync("git", ["config", "user.name", "t"], { cwd: dir });
  spawnSync("git", ["add", "."], { cwd: dir });
  spawnSync("git", ["commit", "-m", "init"], { cwd: dir });
  return dir;
}

function writeTooling(binDir) {
  writeExecutable(
    path.join(binDir, "pnpm"),
    `#!/bin/sh
if [ "$1" = "--version" ]; then echo "9.0.0-fake"; exit 0; fi
exit 0
`
  );
  writeExecutable(
    path.join(binDir, "npm"),
    `#!/bin/sh
prefix=""
while [ $# -gt 0 ]; do
  case "$1" in
    --version) echo "10.9.7-fake"; exit 0 ;;
    --prefix) prefix="$2"; shift 2; continue ;;
    --no-fund|--no-audit|install) shift; continue ;;
    *) shift ;;
  esac
done
if [ -n "$prefix" ]; then
  mkdir -p "$prefix/node_modules/@deepseek-ai/dsh/lib"
  printf '%s\\n' '${FAKE_BIN_SOURCE.replace(/'/g, `'\\''`)}' > "$prefix/node_modules/@deepseek-ai/dsh/lib/bin.js"
  echo '{"lockfileVersion":3,"packages":{"":{},"node_modules/@deepseek-ai/dsh":{"version":"${HARNESS_NPM_VERSION}"}}}' > "$prefix/package-lock.json"
fi
exit 0
`
  );
}

function runSetup(args, env) {
  return spawnSync(process.execPath, [COMPANION, ...args], {
    encoding: "utf8",
    env: { ...process.env, ...env, PATH: `${env.PATH}:${process.env.PATH}` },
    cwd: env.TEST_CWD || process.cwd()
  });
}

test("setup --harness commits runtimeRef and a versioned profile", { skip: !HARNESS_NODE_OK }, () => {
  const dir = makeTempDir();
  const env = isolatedEnv(dir);
  const binDir = path.join(dir, "bin");
  fs.mkdirSync(binDir);
  writeTooling(binDir);
  const checkout = writeFakeCheckout(path.join(dir, "harness"));
  env.PATH = binDir;
  env.DEEPSEEK_API_KEY = "test-key";
  env.PLUGIN_DATA = path.join(dir, "plugin-data");
  env.PLUGIN_ROOT = "";
  delete env.PLUGIN_ROOT;

  const result = runSetup(["setup", "--harness", checkout, "--mode", "minimal", "--json"], env);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.ready, true);
  assert.equal(report.mode.value, "minimal");
  assert.match(report.runtimeRef.detail, /dsh-codex-/);

  const cfg = JSON.parse(fs.readFileSync(path.join(env.DSH_CODEX_PLUGIN_STATE, "config.json"), "utf8"));
  assert.ok(cfg.runtimeRef.profileName.startsWith("dsh-codex-"));
  assert.equal(cfg.defaultMode, "minimal");
  const profileDir = path.join(env.DSH_HOME, "profiles", cfg.runtimeRef.profileName);
  const patch = fs.readFileSync(path.join(profileDir, "cordis.patch.yml"), "utf8");
  assert.match(patch, /managed by dsh-plugin-codex/);
  assert.doesNotMatch(patch, /^\[\]$/m);
});

test("failed plugin add does not replace the previous config", { skip: !HARNESS_NODE_OK }, () => {
  const dir = makeTempDir();
  const env = isolatedEnv(dir);
  const binDir = path.join(dir, "bin");
  fs.mkdirSync(binDir);
  writeTooling(binDir);
  const checkout = writeFakeCheckout(path.join(dir, "harness"));
  env.PATH = binDir;
  env.DEEPSEEK_API_KEY = "test-key";

  const first = runSetup(["setup", "--harness", checkout, "--json"], env);
  assert.equal(first.status, 0, first.stderr);
  const before = JSON.parse(fs.readFileSync(path.join(env.DSH_CODEX_PLUGIN_STATE, "config.json"), "utf8"));

  env.DSH_FAIL_PLUGIN_ADD = "1";
  const second = runSetup(["setup", "--harness", checkout, "--json"], env);
  assert.notEqual(second.status, 0);
  const after = JSON.parse(fs.readFileSync(path.join(env.DSH_CODEX_PLUGIN_STATE, "config.json"), "utf8"));
  assert.equal(after.runtimeRef.profileName, before.runtimeRef.profileName);
});

test("check without PLUGIN_DATA still reads committed runtimeRef", { skip: !HARNESS_NODE_OK }, () => {
  const dir = makeTempDir();
  const env = isolatedEnv(dir);
  const binDir = path.join(dir, "bin");
  fs.mkdirSync(binDir);
  writeTooling(binDir);
  const checkout = writeFakeCheckout(path.join(dir, "harness"));
  env.PATH = binDir;
  env.DEEPSEEK_API_KEY = "test-key";
  delete env.PLUGIN_DATA;
  delete env.PLUGIN_ROOT;

  const setup = runSetup(["setup", "--harness", checkout, "--json"], env);
  assert.equal(setup.status, 0, setup.stderr);
  const check = runSetup(["check", "--json"], env);
  assert.equal(check.status, 0, check.stderr);
  const report = JSON.parse(check.stdout);
  assert.equal(report.runtimeRef.ok, true);
});
