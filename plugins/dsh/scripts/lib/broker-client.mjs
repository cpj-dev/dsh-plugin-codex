import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import process from "node:process";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

import { readJsonFile } from "./fs.mjs";
import { isPidAlive, isRecordedPidAlive, terminateRecordedProcessTree } from "./process.mjs";
import { resolveBrokerDir, resolveBrokerSocketPath, resolveStateDir } from "./state.mjs";
import { ensurePrivateDir, resolveBrokerSocketDir } from "./paths.mjs";
import { getCommittedRuntimeRef } from "./runtime-config.mjs";

export const BROKER_BUSY_RPC_CODE = -32001;
export const BROKER_STALE_SESSION_RPC_CODE = -32002;
export const BROKER_POISONED_RPC_CODE = -32003;
export const DEFAULT_BROKER_RUN_TIMEOUT_MS = 20 * 60 * 1000;

const SCRIPTS_DIR = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const START_WAIT_MS = 15_000;
const START_POLL_MS = 200;
const STARTING_STALE_MS = 30_000;

export function mintBrokerSessionId() {
  return `codex-${randomUUID()}`;
}

export function prepareBrokerSocketDir(env = process.env) {
  const dir = resolveBrokerSocketDir(env);
  ensurePrivateDir(dir, { mode: 0o700 });
  let stat;
  try {
    stat = fs.lstatSync(dir);
  } catch (error) {
    throw new Error(`Cannot inspect broker socket dir ${dir}: ${error.message}`);
  }
  if (!stat.isDirectory()) {
    throw new Error(`Broker socket path ${dir} is not a directory.`);
  }
  if (typeof process.getuid === "function" && stat.uid !== process.getuid()) {
    throw new Error(`Broker socket dir ${dir} is not owned by the current user.`);
  }
  return dir;
}

export function safeUnlinkSocket(socketPath) {
  let stat;
  try {
    stat = fs.lstatSync(socketPath);
  } catch {
    return false;
  }
  if (typeof process.getuid === "function" && stat.uid !== process.getuid()) {
    throw new Error(`Refusing to unlink ${socketPath}: not owned by current user.`);
  }
  if (!stat.isSocket()) {
    throw new Error(`Refusing to unlink ${socketPath}: not a socket.`);
  }
  fs.unlinkSync(socketPath);
  return true;
}

export function resolveBrokerPaths(workspaceRoot, { create = true } = {}) {
  const dir = resolveBrokerDir(workspaceRoot, process.env, { create });
  return {
    dir,
    socketPath: resolveBrokerSocketPath(workspaceRoot),
    pidFile: path.join(dir, "broker.pid"),
    infoFile: path.join(dir, "broker.json"),
    startLockFile: path.join(dir, "broker.starting")
  };
}

function readPid(pidFile) {
  try {
    const pid = Number(fs.readFileSync(pidFile, "utf8").trim());
    return Number.isFinite(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

export function brokerRequest(socketPath, method, params = {}, { timeoutMs = 30_000 } = {}) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(socketPath);
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error(`broker request ${method} timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    let buffer = "";
    socket.setEncoding("utf8");
    socket.on("connect", () => {
      socket.write(`${JSON.stringify({ id: 1, method, params })}\n`);
    });
    socket.on("data", (chunk) => {
      buffer += chunk;
      const index = buffer.indexOf("\n");
      if (index === -1) {
        return;
      }
      clearTimeout(timer);
      socket.end();
      try {
        const message = JSON.parse(buffer.slice(0, index));
        if (message.error) {
          const error = new Error(message.error.message);
          error.rpcCode = message.error.code;
          reject(error);
        } else {
          resolve(message.result);
        }
      } catch (error) {
        reject(error);
      }
    });
    socket.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

export async function getBrokerStatus(workspaceRoot) {
  const { socketPath, pidFile, infoFile } = resolveBrokerPaths(workspaceRoot, { create: false });
  const pid = readPid(pidFile);
  if (!pid || !isPidAlive(pid) || !fs.existsSync(socketPath)) {
    return null;
  }
  try {
    const status = await brokerRequest(socketPath, "status", {}, { timeoutMs: 2000 });
    return { ...status, info: readJsonFile(infoFile) };
  } catch {
    return null;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function tryAcquireStartLock(startLockFile) {
  fs.mkdirSync(path.dirname(startLockFile), { recursive: true, mode: 0o700 });
  try {
    fs.writeFileSync(startLockFile, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }), {
      flag: "wx",
      mode: 0o600
    });
    return true;
  } catch (error) {
    if (error?.code !== "EEXIST") {
      throw error;
    }
    return false;
  }
}

function reclaimStaleStartLock(startLockFile) {
  let starterPid = null;
  let mtimeMs = null;
  try {
    starterPid = JSON.parse(fs.readFileSync(startLockFile, "utf8"))?.pid ?? null;
  } catch {
    // ignore
  }
  try {
    mtimeMs = fs.statSync(startLockFile).mtimeMs;
  } catch {
    return { reclaimed: true, starterPid: null };
  }
  const starterDead = starterPid != null && !isPidAlive(starterPid);
  const expired = mtimeMs != null && Date.now() - mtimeMs > STARTING_STALE_MS;
  if (starterDead || expired) {
    try {
      fs.unlinkSync(startLockFile);
    } catch {
      // ignore
    }
    return { reclaimed: true, starterPid };
  }
  return { reclaimed: false, starterPid };
}

function spawnBrokerDaemon(
  workspaceRoot,
  { socketPath, permissionMode, provider, model, effort, mode, profileName }
) {
  const args = [
    path.join(SCRIPTS_DIR, "dsh-broker.mjs"),
    "serve",
    "--cwd",
    workspaceRoot,
    "--state-dir",
    resolveStateDir(workspaceRoot),
    "--socket",
    socketPath,
    "--permission-mode",
    permissionMode
  ];
  if (provider) {
    args.push("--provider", provider);
  }
  if (model) {
    args.push("--model", model);
  }
  if (effort) {
    args.push("--effort", effort);
  }
  if (mode) {
    args.push("--mode", mode);
  }
  if (profileName) {
    args.push("--profile-name", profileName);
  }
  const child = spawn(process.execPath, args, {
    cwd: workspaceRoot,
    env: process.env,
    detached: true,
    stdio: "ignore",
    windowsHide: true
  });
  child.on("error", () => {
    // The waiter in ensureBroker times out with a readable message.
  });
  child.unref();
}

function mismatchError(field, liveValue, requestedValue) {
  return new Error(
    `The live DSH broker runs ${field} ${liveValue}, but this run resolved ${field} ${requestedValue}. ${field} is fixed when the broker starts: run $dsh:cancel --broker (its in-memory sessions are lost), then rerun.`
  );
}

export function assertBrokerConfigMatches(status, requested = {}) {
  if (!status) {
    return;
  }
  if (requested.mode) {
    const liveMode = status.mode ?? "standard";
    if (liveMode !== requested.mode) {
      throw mismatchError("mode", liveMode, requested.mode);
    }
  }
  if (requested.permissionMode) {
    const livePermission = status.permissionMode ?? "workspace-write";
    if (livePermission !== requested.permissionMode) {
      throw mismatchError("permission", livePermission, requested.permissionMode);
    }
  }
  if (requested.model) {
    const liveModel = status.model;
    if (liveModel && liveModel !== requested.model) {
      throw mismatchError("model", liveModel, requested.model);
    }
  }
  if (requested.effort) {
    const liveEffort = status.effort;
    if (liveEffort && liveEffort !== requested.effort) {
      throw mismatchError("effort", liveEffort, requested.effort);
    }
  }
}

export async function ensureBroker(
  workspaceRoot,
  { permissionMode = "workspace-write", provider = null, model = null, effort = null, mode = null } = {}
) {
  prepareBrokerSocketDir();
  const ref = getCommittedRuntimeRef();
  const profileName = ref?.profileName ?? null;
  const { socketPath, startLockFile } = resolveBrokerPaths(workspaceRoot);
  const deadline = Date.now() + START_WAIT_MS;

  while (Date.now() < deadline) {
    const liveStatus = await getBrokerStatus(workspaceRoot);
    if (liveStatus) {
      if (liveStatus.poisoned) {
        throw new Error(
          `The DSH broker is poisoned (survivors: ${(liveStatus.survivorPids ?? []).join(", ") || "unknown"}). $dsh:cancel --broker will not clear detached processes; confirm the tree is dead, then retry.`
        );
      }
      assertBrokerConfigMatches(liveStatus, { mode, permissionMode, model, effort });
      return socketPath;
    }
    if (!tryAcquireStartLock(startLockFile)) {
      const { reclaimed, starterPid } = reclaimStaleStartLock(startLockFile);
      if (!reclaimed) {
        await sleep(START_POLL_MS);
        if (Date.now() >= deadline) {
          throw new Error(
            `The DSH broker is being started by another process${starterPid ? ` (pid ${starterPid})` : ""} but did not come up in time. Retry, or run $dsh:cancel --broker to reset.`
          );
        }
      }
      continue;
    }

    try {
      const racedStatus = await getBrokerStatus(workspaceRoot);
      if (racedStatus) {
        assertBrokerConfigMatches(racedStatus, { mode, permissionMode, model, effort });
        return socketPath;
      }
      spawnBrokerDaemon(workspaceRoot, {
        socketPath,
        permissionMode,
        provider,
        model,
        effort,
        mode,
        profileName
      });
      while (Date.now() < deadline) {
        if (await getBrokerStatus(workspaceRoot)) {
          return socketPath;
        }
        await sleep(START_POLL_MS);
      }
      throw new Error("The DSH broker did not come up in time. Run $dsh:check.");
    } finally {
      try {
        fs.unlinkSync(startLockFile);
      } catch {
        // ignore
      }
    }
  }
  throw new Error("The DSH broker did not come up in time. Run $dsh:check.");
}

export async function stopBroker(workspaceRoot) {
  const { socketPath, pidFile, infoFile } = resolveBrokerPaths(workspaceRoot);
  const pid = readPid(pidFile);
  try {
    await brokerRequest(socketPath, "broker/shutdown", {}, { timeoutMs: 3000 });
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const alive = pid ? isPidAlive(pid) : fs.existsSync(socketPath);
      if (!alive) {
        return true;
      }
      await sleep(50);
    }
  } catch {
    // fall through
  }
  const info = readJsonFile(infoFile);
  const startTime = info?.processStartTime ?? null;
  if (pid && isRecordedPidAlive(pid, startTime)) {
    const { survivors } = await terminateRecordedProcessTree(pid, startTime);
    if (survivors.length > 0) {
      return false;
    }
    try {
      safeUnlinkSocket(socketPath);
    } catch {
      // ignore
    }
    try {
      fs.unlinkSync(pidFile);
    } catch {
      // ignore
    }
    return true;
  }
  return false;
}
