import fs from "node:fs";
import path from "node:path";

import {
  activateJob,
  claimJobTerminal,
  nowIso,
  patchJobIfActive,
  readStoredJob,
  resolveJobsDir,
  upsertJob,
  writeJobFile
} from "./state.mjs";
import { describePid, readProcessStartTime } from "./process.mjs";
import { getCommittedRuntimeRef } from "./runtime-config.mjs";

export const SESSION_ID_ENV = "DSH_CODEX_SESSION_ID";

export function createJobRecord({
  id,
  kind,
  kindLabel,
  title,
  workspaceRoot,
  jobClass,
  summary,
  write = false,
  broker = false,
  dshSessionId = null,
  ownerSessionId = null,
  agentMode = null,
  runtimeRef = null,
  env = process.env
}) {
  return {
    id,
    kind,
    kindLabel,
    title,
    summary,
    jobClass,
    write,
    workspaceRoot,
    sessionId: ownerSessionId ?? env[SESSION_ID_ENV] ?? null,
    ownerSessionId: ownerSessionId ?? env[SESSION_ID_ENV] ?? null,
    agentMode,
    broker: Boolean(broker),
    dshSessionId,
    runtimeRef: runtimeRef ?? getCommittedRuntimeRef(env),
    status: "running",
    phase: "starting",
    pid: null,
    pidStartTime: null,
    agentPid: null,
    agentStartTime: null,
    bridgePid: process.pid,
    bridgeStartTime: readProcessStartTime(process.pid),
    logFile: null,
    createdAt: nowIso(),
    updatedAt: nowIso(),
    finishedAt: null,
    errorMessage: null
  };
}

export function createJobLogFile(workspaceRoot, jobId, title) {
  const logFile = path.join(resolveJobsDir(workspaceRoot), `${jobId}.log`);
  fs.mkdirSync(path.dirname(logFile), { recursive: true, mode: 0o700 });
  fs.writeFileSync(logFile, `# ${title} (${jobId}) — started ${nowIso()}\n`, { mode: 0o600 });
  return logFile;
}

export function appendLogLine(logFile, line) {
  if (!logFile) {
    return;
  }
  try {
    fs.appendFileSync(logFile, `[${nowIso()}] ${line}\n`, "utf8");
  } catch {
    // log loss is acceptable
  }
}

export function createProgressReporter({ stderr = false, logFile = null, onEvent = null } = {}) {
  return (update) => {
    const message = typeof update === "string" ? update : update?.message;
    if (!message) {
      return;
    }
    if (stderr) {
      process.stderr.write(`${message}\n`);
    }
    appendLogLine(logFile, message);
    if (onEvent && typeof update === "object") {
      onEvent(update);
    }
  };
}

export function createJobProgressUpdater(workspaceRoot, jobId) {
  return (update) => {
    const patch = {};
    if (update.phase) {
      patch.phase = update.phase;
    }
    if (update.agentPid) {
      const identity = describePid(update.agentPid);
      patch.agentPid = identity.pid;
      patch.pid = identity.pid;
      patch.agentStartTime = identity.startTime;
      patch.pidStartTime = identity.startTime;
    }
    if (update.dshSessionId) {
      patch.dshSessionId = update.dshSessionId;
    }
    if (update.dshSessionGeneration) {
      patch.dshSessionGeneration = update.dshSessionGeneration;
    }
    if (Object.keys(patch).length > 0) {
      patchJobIfActive(workspaceRoot, jobId, patch);
    }
  };
}

export function resolveJobKillTargets(job) {
  const targets = [];
  const seen = new Set();
  const add = (pid, startTime) => {
    const numeric = Number(pid);
    if (!numeric || numeric === process.pid || seen.has(numeric)) {
      return;
    }
    seen.add(numeric);
    targets.push({ pid: numeric, startTime: startTime ?? null });
  };
  add(job.agentPid, job.agentStartTime);
  add(job.bridgePid, job.bridgeStartTime);
  add(job.pid, job.pidStartTime);
  return targets;
}

export async function runTrackedJob(job, runner, { logFile = null } = {}) {
  if (!readStoredJob(job.workspaceRoot, job.id)) {
    const seed = { ...job, status: "queued", phase: "queued", logFile };
    writeJobFile(job.workspaceRoot, job.id, seed);
    upsertJob(job.workspaceRoot, seed);
  }
  const worker = describePid(process.pid);
  const activated = activateJob(job.workspaceRoot, job.id, {
    phase: job.phase ?? "running",
    logFile,
    bridgePid: worker.pid,
    bridgeStartTime: worker.startTime
  });
  if (!activated) {
    const message = `Job ${job.id} is no longer active; not starting.`;
    appendLogLine(logFile, message);
    return {
      exitStatus: 1,
      payload: { error: message, cancelled: true },
      rendered: `${message}\n`,
      summary: message
    };
  }
  const record = { ...job, ...activated, status: "running", logFile };

  try {
    const execution = await runner();
    const status = execution.exitStatus === 0 ? "completed" : "failed";
    const claimed = claimJobTerminal(job.workspaceRoot, job.id, status, {
      phase: status,
      errorMessage: status === "failed" ? execution.summary ?? "dsh exited nonzero" : null,
      dshSessionId: execution.dshSessionId ?? record.dshSessionId ?? null,
      dshSessionGeneration: execution.dshSessionGeneration ?? record.dshSessionGeneration ?? null,
      result: {
        rendered: execution.rendered ?? "",
        summary: execution.summary ?? "",
        payload: execution.payload ?? null
      }
    });
    appendLogLine(logFile, claimed ? `Job ${status}.` : "Job finished after cancel; left cancelled.");
    return execution;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    claimJobTerminal(job.workspaceRoot, job.id, "failed", {
      phase: "failed",
      errorMessage: message,
      result: { rendered: `${message}\n`, summary: message, payload: null }
    });
    appendLogLine(logFile, `Job failed: ${message}`);
    return {
      exitStatus: 1,
      payload: { error: message },
      rendered: `${message}\n`,
      summary: message
    };
  }
}
