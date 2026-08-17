import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { writeFileAtomic } from "./fs.mjs";
import {
  resolveConfigFile,
  resolveDispatcherPath,
  resolveInstallsDir,
  resolveRuntimeStateRoot,
  resolveStateRootHash,
  hash16
} from "./paths.mjs";

export function emptyRuntimeRef() {
  return {
    executablePath: null,
    installId: null,
    profileName: null,
    sdkProfileVersion: null,
    profileDigest: null,
    source: null
  };
}

export function readRuntimeConfig(env = process.env) {
  try {
    const parsed = JSON.parse(fs.readFileSync(resolveConfigFile(env, { create: false }), "utf8"));
    if (parsed && typeof parsed === "object") {
      return parsed;
    }
  } catch {
    // missing
  }
  return { runtimeRef: emptyRuntimeRef(), defaultMode: null, reviewGate: false };
}

export function commitRuntimeConfig(next, env = process.env) {
  writeFileAtomic(resolveConfigFile(env), `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  return next;
}

export function getCommittedRuntimeRef(env = process.env) {
  const ref = readRuntimeConfig(env).runtimeRef;
  if (ref && ref.executablePath && fs.existsSync(ref.executablePath)) {
    return ref;
  }
  return null;
}

export function describeAmbientBinaryMismatch(env = process.env) {
  const ambient = env?.DSH_BINARY && String(env.DSH_BINARY).trim();
  const ref = getCommittedRuntimeRef(env);
  if (!ambient || !ref) {
    return null;
  }
  const committed = path.resolve(ref.executablePath);
  const live = path.resolve(ambient);
  if (committed === live) {
    return null;
  }
  return {
    ambient: live,
    committed,
    detail: `DSH_BINARY=${live} differs from committed runtimeRef.executablePath=${committed}. Run $dsh:setup to recapture. Runtime will keep using the committed binary.`
  };
}

export function resolveRunBinary(env = process.env) {
  const ref = getCommittedRuntimeRef(env);
  if (ref) {
    return { binary: ref.executablePath, source: "runtimeRef", ref };
  }
  return { binary: null, source: null, ref: null };
}

export function writeDispatcher(env = process.env) {
  const dispatcher = resolveDispatcherPath(env);
  const configFile = resolveConfigFile(env);
  const body = `#!/bin/sh
set -e
CONFIG="${configFile.replace(/"/g, '\\"')}"
if [ ! -f "$CONFIG" ]; then
  echo "dsh-plugin-codex: missing $CONFIG. Run \\$dsh:setup." >&2
  exit 1
fi
exec node -e '
const fs = require("fs");
const { spawn } = require("child_process");
const cfg = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
const bin = cfg?.runtimeRef?.executablePath;
if (!bin) {
  process.stderr.write("dsh-plugin-codex: config.json has no runtimeRef.executablePath\\n");
  process.exit(1);
}
const child = spawn(bin, process.argv.slice(2), { stdio: "inherit" });
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
' "$CONFIG" "$@"
`;
  fs.mkdirSync(path.dirname(dispatcher), { recursive: true, mode: 0o700 });
  const tmp = `${dispatcher}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, body, { mode: 0o755 });
  fs.renameSync(tmp, dispatcher);
  try {
    fs.chmodSync(dispatcher, 0o755);
  } catch {
    // ignore
  }
  return dispatcher;
}

export function mintInstallId(pin) {
  return `dsh-${pin}-${randomBytes(4).toString("hex")}`;
}

export function mintProfileName({ env = process.env, profileDigest, nonce = randomBytes(4).toString("hex") } = {}) {
  return `dsh-codex-${resolveStateRootHash(env)}-${profileDigest.slice(0, 12)}-${nonce}`;
}

export function readResolvedInstallIdentity(prefix) {
  const lock = path.join(prefix, "package-lock.json");
  if (fs.existsSync(lock)) {
    return fs.readFileSync(lock, "utf8");
  }
  const modules = path.join(prefix, "node_modules");
  if (!fs.existsSync(modules)) {
    return "";
  }
  const rows = [];
  const walk = (dir) => {
    if (!fs.existsSync(dir)) {
      return;
    }
    for (const name of fs.readdirSync(dir).sort()) {
      if (name.startsWith(".")) {
        continue;
      }
      const next = path.join(dir, name);
      if (name.startsWith("@")) {
        walk(next);
        continue;
      }
      const manifest = path.join(next, "package.json");
      if (!fs.existsSync(manifest)) {
        continue;
      }
      try {
        const pkg = JSON.parse(fs.readFileSync(manifest, "utf8"));
        rows.push(`${pkg.name}@${pkg.version}`);
      } catch {
        // skip
      }
    }
  };
  walk(modules);
  return rows.join("\n");
}

export function computeProfileDigest({ sdkSpecs, patchText, executableIdentity, resolvedIdentity = "" }) {
  const hash = createHash("sha256");
  hash.update(String(resolvedIdentity || JSON.stringify(sdkSpecs ?? [])));
  hash.update("\n");
  hash.update(String(patchText ?? ""));
  hash.update("\n");
  hash.update(String(executableIdentity ?? ""));
  return hash.digest("hex");
}

export function newInstallDir(installId, env = process.env) {
  const dir = path.join(resolveInstallsDir(env), installId);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

export function hash16Value(value) {
  return hash16(value);
}

export function resolveRuntimeStateRootForTests(env) {
  return resolveRuntimeStateRoot(env);
}
