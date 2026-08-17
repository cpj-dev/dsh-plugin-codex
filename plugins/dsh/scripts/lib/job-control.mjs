import { isRecordedPidAlive } from "./process.mjs";
import { listJobs, readStoredJob as readStoredJobFile } from "./state.mjs";
import { resolveWorkspaceRoot } from "./workspace.mjs";

export function resolveJobKindLabel(kind, jobClass) {
  const labels = {
    review: "Review",
    critique: "Critique",
    task: "Rescue",
    import: "Import"
  };
  return labels[kind] ?? labels[jobClass] ?? kind;
}

export function sortJobsNewestFirst(jobs) {
  return [...jobs].sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")));
}

export function filterJobsForOwner(jobs, { ownerSessionId } = {}) {
  if (!ownerSessionId) {
    return jobs;
  }
  return jobs.filter((job) => job.sessionId === ownerSessionId);
}

function reconcileJob(job) {
  if (job.status !== "running" && job.status !== "queued") {
    return job;
  }
  const recorded = [
    [job.agentPid, job.agentStartTime],
    [job.bridgePid, job.bridgeStartTime],
    [job.pid, job.pidStartTime]
  ].filter(([pid]) => pid);
  if (recorded.length > 0 && !recorded.some(([pid, startTime]) => isRecordedPidAlive(pid, startTime))) {
    return { ...job, status: "stale", phase: "stale" };
  }
  return job;
}

export function buildStatusSnapshot(cwd, { mine = false, ownerSessionId = null, create = true } = {}) {
  const workspaceRoot = resolveWorkspaceRoot(cwd);
  let jobs = sortJobsNewestFirst(listJobs(workspaceRoot)).map(reconcileJob);
  if (mine) {
    if (!ownerSessionId) {
      throw new Error(
        "$dsh:status --mine needs an owner session id (DSH_CODEX_SESSION_ID). Without one it will not silently list every job."
      );
    }
    jobs = filterJobsForOwner(jobs, { ownerSessionId });
  }
  return { workspaceRoot, jobs };
}

export function buildSingleJobSnapshot(cwd, reference) {
  const workspaceRoot = resolveWorkspaceRoot(cwd);
  const jobs = sortJobsNewestFirst(listJobs(workspaceRoot));
  const exact = jobs.find((job) => job.id === reference);
  const prefixed = exact ?? jobs.find((job) => job.id.startsWith(reference));
  if (!prefixed) {
    throw new Error(`No job found matching "${reference}". Use $dsh:status to list jobs.`);
  }
  const stored = readStoredJobFile(workspaceRoot, prefixed.id);
  return { workspaceRoot, job: reconcileJob(prefixed), stored };
}

const CANCELABLE_STATUSES = new Set(["queued", "running", "stale"]);

export function resolveCancelableJob(cwd, reference) {
  const workspaceRoot = resolveWorkspaceRoot(cwd);
  const jobs = sortJobsNewestFirst(listJobs(workspaceRoot)).map(reconcileJob);
  if (reference) {
    const match = jobs.find((job) => job.id === reference || job.id.startsWith(reference));
    if (!match) {
      throw new Error(`No job found matching "${reference}".`);
    }
    if (!CANCELABLE_STATUSES.has(match.status)) {
      throw new Error(`Job "${match.id}" already finished (${match.status}). Nothing to cancel.`);
    }
    return { workspaceRoot, job: match };
  }
  const active = jobs.find((job) => CANCELABLE_STATUSES.has(job.status));
  if (!active) {
    throw new Error("No active job to cancel.");
  }
  return { workspaceRoot, job: active };
}

export function resolveResultJob(cwd, reference) {
  const workspaceRoot = resolveWorkspaceRoot(cwd);
  const jobs = sortJobsNewestFirst(listJobs(workspaceRoot));
  const job = reference
    ? jobs.find((entry) => entry.id === reference || entry.id.startsWith(reference))
    : jobs.find((entry) => entry.status === "completed" || entry.status === "failed");
  if (!job) {
    throw new Error(reference ? `No job found matching "${reference}".` : "No finished job found.");
  }
  return { workspaceRoot, job, stored: readStoredJobFile(workspaceRoot, job.id) };
}
