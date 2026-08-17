#!/usr/bin/env node
import fs from "node:fs";

import { listJobs } from "../scripts/lib/state.mjs";
import { resolveWorkspaceRoot } from "../scripts/lib/workspace.mjs";

let input = {};
try {
  const raw = fs.readFileSync(0, "utf8").trim();
  input = raw ? JSON.parse(raw) : {};
} catch {
  input = {};
}

const cwd = input.cwd || process.cwd();
const workspaceRoot = resolveWorkspaceRoot(cwd);
const finished = listJobs(workspaceRoot).filter(
  (job) => (job.status === "completed" || job.status === "failed") && !job.resultViewed
);
if (finished.length > 0) {
  process.stdout.write(`A DeepSeek Harness job finished. Open it with $dsh:result ${finished[0].id}.\n`);
}
