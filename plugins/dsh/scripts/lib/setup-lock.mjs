import fs from "node:fs";
import { randomBytes } from "node:crypto";

import { isPidAlive, readProcessStartTime } from "./process.mjs";
import { resolveSetupLockPath } from "./paths.mjs";

function sleepMs(ms) {
  const duration = Math.max(0, Number(ms) || 0);
  if (duration <= 0) {
    return;
  }
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, duration);
}

function readLock(lockPath) {
  try {
    return JSON.parse(fs.readFileSync(lockPath, "utf8"));
  } catch {
    return null;
  }
}

function lockIsLive(record) {
  if (!record?.pid) {
    return false;
  }
  if (!isPidAlive(record.pid)) {
    return false;
  }
  if (!record.startTime) {
    return true;
  }
  const current = readProcessStartTime(record.pid);
  if (!current) {
    return true;
  }
  return current === record.startTime;
}

export function acquireSetupLock(env = process.env, { retries = 200, retryMs = 50 } = {}) {
  const lockPath = resolveSetupLockPath(env);
  const token = randomBytes(16).toString("hex");
  const startTime = readProcessStartTime(process.pid);
  const payload = JSON.stringify({
    pid: process.pid,
    startTime,
    token,
    createdAt: new Date().toISOString()
  });

  for (let attempt = 0; attempt < retries; attempt += 1) {
    try {
      const fd = fs.openSync(lockPath, "wx", 0o600);
      try {
        fs.writeFileSync(fd, `${payload}\n`);
      } finally {
        fs.closeSync(fd);
      }
      return { lockPath, token, release: () => releaseSetupLock(lockPath, token) };
    } catch (error) {
      if (error?.code !== "EEXIST") {
        throw error;
      }
      const existing = readLock(lockPath);
      if (!lockIsLive(existing)) {
        try {
          fs.unlinkSync(lockPath);
          continue;
        } catch {
          // raced
        }
      }
      sleepMs(retryMs);
    }
  }
  throw new Error(`Timed out acquiring setup lock at ${lockPath}`);
}

export function releaseSetupLock(lockPath, token) {
  const existing = readLock(lockPath);
  if (existing && token && existing.token !== token) {
    return false;
  }
  try {
    fs.unlinkSync(lockPath);
    return true;
  } catch {
    return false;
  }
}

export async function withSetupLock(fn, env = process.env) {
  const held = acquireSetupLock(env);
  try {
    return await fn(held);
  } finally {
    held.release();
  }
}
