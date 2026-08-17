import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import process from "node:process";

export function runCommand(command, args = [], options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd,
    env: options.env ?? process.env,
    input: options.input,
    encoding: "utf8",
    maxBuffer: options.maxBuffer ?? 16 * 1024 * 1024,
    windowsHide: true
  });
  return {
    status: result.status ?? (result.signal ? 1 : 0),
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    error: result.error ?? null
  };
}

export function binaryAvailable(command, args = ["--version"], options = {}) {
  const result = runCommand(command, args, options);
  if (result.error) {
    return { available: false, detail: result.error.message };
  }
  if (result.status !== 0) {
    return {
      available: false,
      detail: (result.stderr || result.stdout || `exit ${result.status}`).trim()
    };
  }
  const firstLine = (result.stdout || result.stderr || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  return { available: true, detail: firstLine ?? "ok" };
}

export function isZombieState(statField) {
  return String(statField ?? "").trim().charAt(0).toUpperCase() === "Z";
}

export function readProcessState(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    const close = stat.lastIndexOf(")");
    if (close !== -1) {
      return stat.slice(close + 2, close + 3);
    }
  } catch {
    // not Linux or /proc unavailable
  }
  const result = runCommand("ps", ["-p", String(pid), "-o", "stat="]);
  if (result.status !== 0) {
    return null;
  }
  return result.stdout.trim() || null;
}

export function isPidAlive(pid) {
  if (!pid) {
    return false;
  }
  try {
    process.kill(Number(pid), 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

export function isRunnablePid(pid) {
  if (!isPidAlive(pid)) {
    return false;
  }
  const state = readProcessState(pid);
  return !(state && isZombieState(state));
}

export function describePid(pid) {
  const numeric = Number(pid);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return { pid: null, startTime: null };
  }
  return { pid: numeric, startTime: readProcessStartTime(numeric) };
}

export function isRecordedPidAlive(pid, startTime) {
  if (!isPidAlive(pid)) {
    return false;
  }
  if (!startTime) {
    return true;
  }
  const current = readProcessStartTime(pid);
  if (!current) {
    return true;
  }
  return current === startTime;
}

export function readProcessStartTime(pid) {
  const result = runCommand("ps", ["-p", String(pid), "-o", "lstart="]);
  if (result.status !== 0) {
    return null;
  }
  const value = result.stdout.trim();
  return value || null;
}

function listChildPids(pid) {
  try {
    const out = execFileSync("pgrep", ["-P", String(pid)], { encoding: "utf8" });
    return out
      .split(/\r?\n/)
      .map((line) => Number(line.trim()))
      .filter((value) => Number.isFinite(value) && value > 0);
  } catch {
    return [];
  }
}

function collectProcessTree(root, seen = new Set()) {
  if (seen.has(root)) {
    return seen;
  }
  seen.add(root);
  for (const child of listChildPids(root)) {
    collectProcessTree(child, seen);
  }
  return seen;
}

function signalAll(pids, signal) {
  for (const p of pids) {
    try {
      process.kill(p, signal);
    } catch {
      // already gone
    }
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function pollUntilDead(pids, deadlineMs, pollMs) {
  let survivors = pids.filter(isRunnablePid);
  const deadline = Date.now() + deadlineMs;
  while (survivors.length > 0 && Date.now() < deadline) {
    await sleep(pollMs);
    survivors = survivors.filter(isRunnablePid);
  }
  return survivors;
}

export async function terminateRecordedProcessTree(pid, startTime, options = {}) {
  if (!isRecordedPidAlive(pid, startTime)) {
    return { pids: [], survivors: [], skipped: true };
  }
  return terminateProcessTree(pid, options);
}

export async function terminateProcessTree(pid, { graceMs = 2000, pollMs = 50, confirmMs = 500 } = {}) {
  const target = Number(pid);
  if (!Number.isFinite(target) || target <= 0) {
    return { pids: [], survivors: [] };
  }

  const pids = [...collectProcessTree(target)];
  signalAll(pids, "SIGTERM");

  let survivors = await pollUntilDead(pids, graceMs, pollMs);
  if (survivors.length > 0) {
    const expanded = new Set();
    for (const p of survivors) {
      collectProcessTree(p, expanded);
    }
    signalAll([...expanded], "SIGKILL");
    survivors = await pollUntilDead([...expanded], confirmMs, pollMs);
  }
  return { pids, survivors };
}
