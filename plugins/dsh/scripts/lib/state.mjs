import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { writeFileAtomic } from "./fs.mjs";
import { resolveBrokerSocketPath, resolveRuntimeStateRoot, resolveWorkspaceStateDir } from "./paths.mjs";
import { isRecordedPidAlive, readProcessStartTime } from "./process.mjs";

const STATE_VERSION = 1;
const STATE_FILE_NAME = "state.json";
const LOCK_FILE_NAME = "state.json.lock";
const JOBS_DIR_NAME = "jobs";
const BROKER_DIR_NAME = "broker";
const MAX_JOBS = 50;
const LOCK_MAX_ATTEMPTS = 100;
const LOCK_RETRY_MS = 20;

export function nowIso() {
  return new Date().toISOString();
}

function sleepMs(ms) {
  const duration = Math.max(0, Number(ms) || 0);
  if (duration <= 0) {
    return;
  }
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, duration);
}

function defaultState() {
  return { version: STATE_VERSION, config: {}, jobs: [] };
}

export function resolveStateDir(cwd, env = process.env, { create = true } = {}) {
  return resolveWorkspaceStateDir(cwd, env, { create });
}

export function resolveStateFile(cwd, env = process.env, { create = true } = {}) {
  return path.join(resolveStateDir(cwd, env, { create }), STATE_FILE_NAME);
}

export function resolveJobsDir(cwd, env = process.env, { create = true } = {}) {
  return path.join(resolveStateDir(cwd, env, { create }), JOBS_DIR_NAME);
}

export function resolveBrokerDir(cwd, env = process.env, { create = true } = {}) {
  return path.join(resolveStateDir(cwd, env, { create }), BROKER_DIR_NAME);
}

export { resolveBrokerSocketPath };

export function ensureStateDir(cwd, env = process.env) {
  const dir = resolveStateDir(cwd, env);
  fs.mkdirSync(path.join(dir, JOBS_DIR_NAME), { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(dir, BROKER_DIR_NAME), { recursive: true, mode: 0o700 });
  return dir;
}

function readStateLock(lockPath) {
  try {
    return JSON.parse(fs.readFileSync(lockPath, "utf8"));
  } catch {
    return null;
  }
}

function reclaimStaleStateLock(lockPath) {
  const record = readStateLock(lockPath);
  if (!record?.pid) {
    try {
      fs.unlinkSync(lockPath);
      return true;
    } catch {
      return false;
    }
  }
  if (isRecordedPidAlive(record.pid, record.startTime)) {
    return false;
  }
  try {
    fs.unlinkSync(lockPath);
    return true;
  } catch {
    return false;
  }
}

export function withStateLock(cwd, fn, env = process.env) {
  ensureStateDir(cwd, env);
  const lockPath = path.join(resolveStateDir(cwd, env), LOCK_FILE_NAME);

  for (let attempt = 0; attempt < LOCK_MAX_ATTEMPTS; attempt += 1) {
    let fd = null;
    try {
      fd = fs.openSync(lockPath, "wx", 0o600);
      fs.writeFileSync(
        fd,
        `${JSON.stringify({ pid: process.pid, startTime: readProcessStartTime(process.pid), createdAt: nowIso() })}\n`
      );
    } catch (error) {
      if (error?.code === "EEXIST") {
        if (reclaimStaleStateLock(lockPath)) {
          continue;
        }
        sleepMs(LOCK_RETRY_MS);
        continue;
      }
      throw error;
    }
    try {
      return fn();
    } finally {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
      try {
        fs.unlinkSync(lockPath);
      } catch {
        // ignore
      }
    }
  }
  throw new Error(`Timed out acquiring state lock at ${lockPath}`);
}

export function loadState(cwd, env = process.env, { create = true } = {}) {
  try {
    const parsed = JSON.parse(fs.readFileSync(resolveStateFile(cwd, env, { create }), "utf8"));
    if (parsed && typeof parsed === "object" && Array.isArray(parsed.jobs)) {
      return parsed;
    }
  } catch {
    // start empty
  }
  return defaultState();
}

export function loadStateFromDir(stateDir) {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(stateDir, STATE_FILE_NAME), "utf8"));
    if (parsed && typeof parsed === "object" && Array.isArray(parsed.jobs)) {
      return parsed;
    }
  } catch {
    // empty
  }
  return defaultState();
}

export function listWorkspaceStateDirs(env = process.env) {
  const stateRoot = path.join(resolveRuntimeStateRoot(env, { create: false }), "state");
  if (!fs.existsSync(stateRoot)) {
    return [];
  }
  return fs
    .readdirSync(stateRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(stateRoot, entry.name));
}

export function collectActiveWork(env = process.env) {
  const jobs = [];
  const brokers = [];
  for (const dir of listWorkspaceStateDirs(env)) {
    const state = loadStateFromDir(dir);
    for (const job of state.jobs) {
      if (job.status === "queued" || job.status === "running") {
        jobs.push({ ...job, stateDir: dir });
      }
    }
    const pidFile = path.join(dir, BROKER_DIR_NAME, "broker.pid");
    const infoFile = path.join(dir, BROKER_DIR_NAME, "broker.json");
    try {
      const pid = Number(fs.readFileSync(pidFile, "utf8").trim());
      let startTime = null;
      try {
        startTime = JSON.parse(fs.readFileSync(infoFile, "utf8"))?.processStartTime ?? null;
      } catch {
        startTime = null;
      }
      if (Number.isFinite(pid) && pid > 0 && isRecordedPidAlive(pid, startTime)) {
        brokers.push({ pid, startTime, stateDir: dir });
      }
    } catch {
      // none
    }
  }
  return { jobs, brokers, active: jobs.length > 0 || brokers.length > 0 };
}

export function markJobViewed(cwd, jobId, env = process.env) {
  return withStateLock(
    cwd,
    () => {
      const state = loadState(cwd, env);
      const index = state.jobs.findIndex((job) => job.id === jobId);
      if (index === -1) {
        return null;
      }
      const next = { ...state.jobs[index], resultViewed: true, updatedAt: nowIso() };
      state.jobs[index] = next;
      saveState(cwd, state, env);
      const stored = readStoredJob(cwd, jobId, env);
      if (stored) {
        writeJobFile(cwd, jobId, { ...stored, resultViewed: true, updatedAt: next.updatedAt }, env);
      }
      return next;
    },
    env
  );
}

export function saveState(cwd, state, env = process.env) {
  ensureStateDir(cwd, env);
  writeFileAtomic(resolveStateFile(cwd, env), JSON.stringify(state, null, 2));
}

export function generateJobId(prefix) {
  return `${prefix}-${randomUUID().replace(/-/g, "").slice(0, 8)}`;
}

export function listJobs(cwd, env = process.env) {
  return loadState(cwd, env).jobs;
}

function unlinkJobFiles(cwd, jobId, env = process.env) {
  for (const suffix of [".json", ".log"]) {
    try {
      fs.unlinkSync(path.join(resolveJobsDir(cwd, env), `${jobId}${suffix}`));
    } catch {
      // gone
    }
  }
}

export function upsertJob(cwd, job, env = process.env) {
  withStateLock(
    cwd,
    () => {
      const state = loadState(cwd, env);
      const jobs = state.jobs.filter((existing) => existing.id !== job.id);
      jobs.unshift(job);
      while (jobs.length > MAX_JOBS) {
        const removed = jobs.pop();
        unlinkJobFiles(cwd, removed.id, env);
      }
      saveState(cwd, { ...state, jobs }, env);
    },
    env
  );
}

export function writeJobFile(cwd, jobId, record, env = process.env) {
  ensureStateDir(cwd, env);
  writeFileAtomic(path.join(resolveJobsDir(cwd, env), `${jobId}.json`), JSON.stringify(record, null, 2));
}

export function readStoredJob(cwd, jobId, env = process.env) {
  try {
    return JSON.parse(fs.readFileSync(path.join(resolveJobsDir(cwd, env), `${jobId}.json`), "utf8"));
  } catch {
    return null;
  }
}

export function activateJob(cwd, jobId, patch = {}, env = process.env) {
  return withStateLock(
    cwd,
    () => {
      const state = loadState(cwd, env);
      const index = state.jobs.findIndex((job) => job.id === jobId);
      if (index === -1) {
        return null;
      }
      const existing = state.jobs[index];
      if (existing.status !== "queued" && existing.status !== "running") {
        return null;
      }
      const next = { ...existing, ...patch, status: "running", updatedAt: nowIso() };
      state.jobs[index] = next;
      saveState(cwd, state, env);
      const stored = readStoredJob(cwd, jobId, env);
      writeJobFile(cwd, jobId, stored ? { ...stored, ...next } : next, env);
      return next;
    },
    env
  );
}

export function patchJobIfActive(cwd, jobId, patch, env = process.env) {
  return withStateLock(
    cwd,
    () => {
      const state = loadState(cwd, env);
      const index = state.jobs.findIndex((job) => job.id === jobId);
      if (index === -1) {
        return null;
      }
      const existing = state.jobs[index];
      if (existing.status !== "queued" && existing.status !== "running") {
        return existing;
      }
      const next = { ...existing, ...patch, updatedAt: nowIso() };
      state.jobs[index] = next;
      saveState(cwd, state, env);
      const stored = readStoredJob(cwd, jobId, env);
      if (stored) {
        writeJobFile(cwd, jobId, { ...stored, ...patch, updatedAt: nowIso() }, env);
      }
      return next;
    },
    env
  );
}

export function claimJobTerminal(cwd, jobId, status, extra = {}, env = process.env) {
  return withStateLock(
    cwd,
    () => {
      const state = loadState(cwd, env);
      const index = state.jobs.findIndex((job) => job.id === jobId);
      if (index === -1) {
        return null;
      }
      const existing = state.jobs[index];
      if (existing.status !== "queued" && existing.status !== "running") {
        return null;
      }
      const next = { ...existing, ...extra, status, finishedAt: nowIso(), updatedAt: nowIso() };
      state.jobs[index] = next;
      saveState(cwd, state, env);
      const stored = readStoredJob(cwd, jobId, env);
      if (stored) {
        writeJobFile(
          cwd,
          jobId,
          { ...stored, ...extra, status, finishedAt: next.finishedAt, updatedAt: next.updatedAt },
          env
        );
      }
      return next;
    },
    env
  );
}

export function purgeExpiredJobs(cwd, { maxAgeMs = 14 * 24 * 60 * 60 * 1000 } = {}, env = process.env) {
  const cutoff = Date.now() - maxAgeMs;
  return withStateLock(
    cwd,
    () => {
      const state = loadState(cwd, env);
      const kept = [];
      const removed = [];
      for (const job of state.jobs) {
        const stamp = Date.parse(job.finishedAt ?? job.updatedAt ?? job.createdAt ?? "");
        const terminal = !["queued", "running"].includes(job.status);
        if (terminal && Number.isFinite(stamp) && stamp < cutoff) {
          unlinkJobFiles(cwd, job.id, env);
          removed.push(job.id);
        } else {
          kept.push(job);
        }
      }
      saveState(cwd, { ...state, jobs: kept }, env);
      return removed;
    },
    env
  );
}
