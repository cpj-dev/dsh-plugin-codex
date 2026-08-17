import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
export const COMPANION = path.join(REPO_ROOT, "plugins/dsh/scripts/dsh-companion.mjs");

export function makeTempDir(prefix = "dsh-codex-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function writeExecutable(file, body) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body, { mode: 0o755 });
  return file;
}

export function runCompanion(args, env = {}) {
  const result = spawnSync(process.execPath, [COMPANION, ...args], {
    encoding: "utf8",
    env: { ...process.env, ...env },
    cwd: env.TEST_CWD || process.cwd()
  });
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? ""
  };
}

export function isolatedEnv(dir) {
  // macOS sun_path is 104 bytes. Nesting mkdtemp under TMPDIR makes the
  // broker socket unbindable (listen EINVAL). Keep the socket dir short.
  const shortTmp = path.join("/tmp", `dc${process.pid.toString(36)}${path.basename(dir).slice(-6)}`);
  fs.mkdirSync(shortTmp, { recursive: true, mode: 0o700 });
  return {
    DSH_CODEX_PLUGIN_STATE: path.join(dir, "state-root"),
    DSH_HOME: path.join(dir, "dsh-home"),
    HOME: dir,
    TMPDIR: shortTmp
  };
}

export async function withEnv(overrides, fn) {
  const saved = {};
  for (const [key, value] of Object.entries(overrides)) {
    saved[key] = process.env[key];
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
  try {
    return await fn();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
}

export function initGitRepo(dir) {
  fs.mkdirSync(dir, { recursive: true });
  spawnSync("git", ["init"], { cwd: dir, encoding: "utf8" });
  spawnSync("git", ["config", "user.email", "test@example.com"], { cwd: dir, encoding: "utf8" });
  spawnSync("git", ["config", "user.name", "Test"], { cwd: dir, encoding: "utf8" });
  return dir;
}
