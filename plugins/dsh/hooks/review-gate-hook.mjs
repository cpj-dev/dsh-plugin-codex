#!/usr/bin/env node
/**
 * Optional Stop review gate. Off by default; enable with $dsh:setup --enable-review-gate.
 * Reads runtimeStateRoot config, never PLUGIN_DATA job state.
 */

import fs from "node:fs";

import { readRuntimeConfig } from "../scripts/lib/runtime-config.mjs";
import { listJobs } from "../scripts/lib/state.mjs";
import { resolveWorkspaceRoot } from "../scripts/lib/workspace.mjs";

function readHookInput() {
  try {
    const raw = fs.readFileSync(0, "utf8").trim();
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

const input = readHookInput();
const config = readRuntimeConfig();
if (!config.reviewGate) {
  process.exit(0);
}

const cwd = input.cwd || process.cwd();
let recentReview = false;
try {
  const jobs = listJobs(resolveWorkspaceRoot(cwd));
  recentReview = jobs.some(
    (job) =>
      (job.kind === "review" || job.kind === "critique") &&
      Date.parse(job.createdAt ?? "") > Date.now() - 30 * 60 * 1000
  );
} catch {
  recentReview = false;
}

if (!recentReview) {
  process.stdout.write(
    "Review gate: no recent $dsh:review / $dsh:critique in this workspace. Consider $dsh:review before stopping.\n"
  );
}
