#!/usr/bin/env node
/**
 * SessionStart: persist hook metadata under PLUGIN_DATA only.
 * Jobs live in runtimeStateRoot — never here.
 */

import fs from "node:fs";
import path from "node:path";

function readHookInput() {
  try {
    const raw = fs.readFileSync(0, "utf8").trim();
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

const input = readHookInput();
const pluginData = process.env.PLUGIN_DATA;
const sessionId = String(input.session_id ?? "");
if (pluginData && sessionId && /^[A-Za-z0-9._-]+$/.test(sessionId)) {
  const dir = path.join(pluginData, "sessions");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(
    path.join(dir, `${sessionId}.json`),
    `${JSON.stringify({
      sessionId: input.session_id,
      cwd: input.cwd ?? null,
      source: input.source ?? null,
      transcriptPath: input.transcript_path ?? null,
      startedAt: new Date().toISOString()
    }, null, 2)}\n`,
    { mode: 0o600 }
  );
}

process.stdout.write("DeepSeek Harness is available via $dsh:check, $dsh:review, $dsh:rescue.\n");
