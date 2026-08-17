/**
 * Directory contract for the Codex plugin.
 *
 * runtimeStateRoot = DSH_CODEX_PLUGIN_STATE ?? ~/.dsh/codex-plugin
 * hookMetadataRoot = PLUGIN_DATA (hook processes only; never job/config)
 *
 * Machine-wide: config.json, bin/dsh, installs/
 * Workspace:    state/<slug>-<hash16(realpath(workspaceRoot))>/
 */

import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { resolveWorkspaceRoot, realpathOrSelf } from "./workspace.mjs";

export const STATE_ENV = "DSH_CODEX_PLUGIN_STATE";
export const DEFAULT_RUNTIME_STATE_ROOT = path.join(os.homedir(), ".dsh", "codex-plugin");

export function hash16(value) {
  return createHash("sha256").update(String(value)).digest("hex").slice(0, 16);
}

export function ensurePrivateDir(dir, { mode = 0o700 } = {}) {
  fs.mkdirSync(dir, { recursive: true, mode });
  try {
    fs.chmodSync(dir, mode);
  } catch {
    // best-effort
  }
  return dir;
}

export function resolveRuntimeStateRoot(env = process.env, { create = true } = {}) {
  const override = env?.[STATE_ENV];
  const dir =
    override && String(override).trim()
      ? path.resolve(String(override).trim())
      : DEFAULT_RUNTIME_STATE_ROOT;
  return create ? ensurePrivateDir(dir) : dir;
}

export function resolveStateRootHash(env = process.env) {
  const root = resolveRuntimeStateRoot(env, { create: false });
  if (!fs.existsSync(root)) {
    return hash16(path.resolve(root));
  }
  return hash16(realpathOrSelf(root));
}

export function workspaceSlugAndHash(cwd) {
  const workspaceRoot = resolveWorkspaceRoot(cwd);
  const canonical = realpathOrSelf(workspaceRoot);
  const slugSource = path.basename(workspaceRoot) || "workspace";
  const slug = slugSource.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "workspace";
  return { workspaceRoot: canonical, slug, hash: hash16(canonical), ns: `${slug}-${hash16(canonical)}` };
}

export function resolveWorkspaceStateDir(cwd, env = process.env, { create = true } = {}) {
  const { ns } = workspaceSlugAndHash(cwd);
  const dir = path.join(resolveRuntimeStateRoot(env, { create }), "state", ns);
  if (create) {
    ensurePrivateDir(dir);
    ensurePrivateDir(path.join(dir, "jobs"));
    ensurePrivateDir(path.join(dir, "broker"));
    ensurePrivateDir(path.join(dir, "overlays"));
  }
  return dir;
}

export function resolveConfigFile(env = process.env, { create = true } = {}) {
  return path.join(resolveRuntimeStateRoot(env, { create }), "config.json");
}

export function resolveDispatcherPath(env = process.env) {
  return path.join(resolveRuntimeStateRoot(env), "bin", "dsh");
}

export function resolveInstallsDir(env = process.env) {
  return path.join(resolveRuntimeStateRoot(env), "installs");
}

export function expandDshHome(env = process.env) {
  const raw = env?.DSH_HOME && String(env.DSH_HOME).trim() ? String(env.DSH_HOME).trim() : path.join(os.homedir(), ".dsh");
  return path.resolve(raw);
}

export function resolveDshHome(env = process.env) {
  const expanded = expandDshHome(env);
  ensurePrivateDir(expanded);
  ensurePrivateDir(path.join(expanded, ".locks"));
  return realpathOrSelf(expanded);
}

export function resolveSetupLockPath(env = process.env) {
  return path.join(resolveDshHome(env), ".locks", "dsh-plugin-codex.setup.lock");
}

export function resolveBrokerSocketDir(env = process.env) {
  const tmp = env?.TMPDIR && String(env.TMPDIR).trim() ? String(env.TMPDIR).trim() : os.tmpdir();
  const dir = path.join(tmp, `dsh-codex-${process.getuid?.() ?? "user"}`);
  return dir;
}

export function resolveBrokerSocketPath(cwd, env = process.env) {
  const { hash } = workspaceSlugAndHash(cwd);
  const stateHash = resolveStateRootHash(env).slice(0, 8);
  return path.join(resolveBrokerSocketDir(env), `${stateHash}-${hash}.sock`);
}
