import path from "node:path";
import fs from "node:fs";

import { runCommand } from "./process.mjs";

export function resolveWorkspaceRoot(cwd) {
  const base = path.resolve(cwd ?? process.cwd());
  const result = runCommand("git", ["rev-parse", "--show-toplevel"], { cwd: base });
  if (result.status === 0) {
    const top = result.stdout.trim();
    if (top) {
      return realpathOrSelf(top);
    }
  }
  return realpathOrSelf(base);
}

export function realpathOrSelf(target) {
  try {
    return fs.realpathSync.native(target);
  } catch {
    try {
      return fs.realpathSync(target);
    } catch {
      return path.resolve(target);
    }
  }
}
