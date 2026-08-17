#!/usr/bin/env node
/**
 * Thin stdio JSON-RPC MCP server. Each tool is one companion invocation.
 * cwd is required. Does not read PLUGIN_DATA or DSH_BINARY for job state.
 */

import { spawn } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const COMPANION = path.resolve(fileURLToPath(new URL("../dsh-companion.mjs", import.meta.url)));

const OUTPUT_SCHEMA = {
  type: "object",
  additionalProperties: true
};

const TOOLS = {
  dsh_check: {
    description: "Readiness probe for DeepSeek Harness from Codex.",
    command: "check",
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    properties: {}
  },
  dsh_setup: {
    description: "Install the pinned dsh CLI and commit runtimeRef + profile.",
    command: "setup",
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    properties: {
      harness: { type: "string" },
      mode: { type: "string", enum: ["standard", "minimal", "anchored-standard"] },
      enableReviewGate: { type: "boolean" },
      disableReviewGate: { type: "boolean" }
    }
  },
  dsh_review: {
    description: "Read-only review of local git changes. Persists a job record.",
    command: "review",
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    properties: {
      base: { type: "string" },
      scope: { type: "string", enum: ["auto", "working-tree", "branch"] },
      model: { type: "string" },
      effort: { type: "string", enum: ["low", "medium", "high", "max"] },
      mode: { type: "string", enum: ["standard", "minimal", "anchored-standard"] },
      background: { type: "boolean" },
      wait: { type: "boolean" },
      focus: { type: "string" }
    }
  },
  dsh_critique: {
    description: "Adversarial critique of local git changes. Persists a job record.",
    command: "critique",
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    properties: {
      base: { type: "string" },
      scope: { type: "string", enum: ["auto", "working-tree", "branch"] },
      model: { type: "string" },
      effort: { type: "string", enum: ["low", "medium", "high", "max"] },
      mode: { type: "string", enum: ["standard", "minimal", "anchored-standard"] },
      background: { type: "boolean" },
      wait: { type: "boolean" },
      focus: { type: "string" }
    }
  },
  dsh_run: {
    description: "Run a DeepSeek Harness task. Default sandbox is read-only.",
    command: "run",
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    properties: {
      prompt: { type: "string" },
      promptFile: { type: "string" },
      write: { type: "boolean" },
      session: { type: "boolean" },
      resume: { type: "boolean" },
      resumeLast: { type: "boolean" },
      fresh: { type: "boolean" },
      background: { type: "boolean" },
      wait: { type: "boolean" },
      model: { type: "string" },
      effort: { type: "string", enum: ["low", "medium", "high", "max"] },
      mode: { type: "string", enum: ["standard", "minimal", "anchored-standard"] },
      timeoutMs: { type: "integer" }
    }
  },
  dsh_rescue: {
    description: "Write-capable delegated investigation or fix.",
    command: "rescue",
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    properties: {
      prompt: { type: "string" },
      session: { type: "boolean" },
      resume: { type: "boolean" },
      background: { type: "boolean" },
      wait: { type: "boolean" },
      model: { type: "string" },
      effort: { type: "string" },
      mode: { type: "string" }
    }
  },
  dsh_status: {
    description: "List jobs or inspect one job. May reconcile stale pids.",
    command: "status",
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    properties: {
      jobId: { type: "string" },
      mine: { type: "boolean" },
      wait: { type: "boolean" }
    }
  },
  dsh_result: {
    description: "Replay the stored result of a finished job.",
    command: "result",
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    properties: { jobId: { type: "string" } }
  },
  dsh_cancel: {
    description: "Cancel a job, stop the broker, or purge expired records.",
    command: "cancel",
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    properties: {
      jobId: { type: "string" },
      broker: { type: "boolean" },
      purge: { type: "boolean" },
      purgeRuntime: { type: "boolean" }
    }
  },
  dsh_import: {
    description: "Experimental: import an explicit transcript file into a broker session.",
    command: "import",
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    properties: {
      source: { type: "string" },
      write: { type: "boolean" }
    },
    requiredExtra: ["source"]
  }
};

function toolSchema(name) {
  const tool = TOOLS[name];
  return {
    name,
    description: tool.description,
    inputSchema: {
      type: "object",
      required: ["cwd", ...(tool.requiredExtra ?? [])],
      properties: {
        cwd: { type: "string", description: "Absolute project directory. Required because MCP starts in the plugin cache." },
        ...tool.properties
      }
    },
    outputSchema: OUTPUT_SCHEMA,
    annotations: tool.annotations
  };
}

function buildArgs(name, args) {
  const tool = TOOLS[name];
  const argv = [tool.command, "--json", "--cwd", args.cwd];
  const map = {
    harness: "--harness",
    mode: "--mode",
    base: "--base",
    scope: "--scope",
    model: "--model",
    effort: "--effort",
    source: "--source",
    promptFile: "--prompt-file"
  };
  for (const [key, flag] of Object.entries(map)) {
    if (args[key] != null && args[key] !== "") {
      argv.push(flag, String(args[key]));
    }
  }
  if (args.background) argv.push("--background");
  if (args.write) argv.push("--write");
  if (args.session) argv.push("--session");
  if (args.resume) argv.push("--resume");
  if (args.resumeLast) argv.push("--resume-last");
  if (args.fresh) argv.push("--fresh");
  if (args.mine) argv.push("--mine");
  if (args.wait) argv.push("--wait");
  if (args.broker) argv.push("--broker");
  if (args.purge) argv.push("--purge");
  if (args.purgeRuntime) argv.push("--purge-runtime");
  if (args.enableReviewGate) argv.push("--enable-review-gate");
  if (args.disableReviewGate) argv.push("--disable-review-gate");
  if (args.timeoutMs != null) argv.push("--timeout-ms", String(args.timeoutMs));
  if (args.jobId) argv.push(String(args.jobId));
  if (args.prompt) argv.push(String(args.prompt));
  if (args.focus) argv.push(String(args.focus));
  return argv;
}

function runCompanion(argv, cwd) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [COMPANION, ...argv], {
      cwd,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (c) => {
      stdout += c;
    });
    child.stderr.on("data", (c) => {
      stderr += c;
    });
    child.on("error", (error) => {
      resolve({ code: 1, stdout: "", stderr: error.message });
    });
    child.on("close", (code) => {
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", async (chunk) => {
  buffer += chunk;
  let idx = buffer.indexOf("\n");
  while (idx !== -1) {
    const line = buffer.slice(0, idx);
    buffer = buffer.slice(idx + 1);
    idx = buffer.indexOf("\n");
    if (!line.trim()) continue;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      continue;
    }
    if (msg.method === "initialize") {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "dsh-plugin-codex", version: "0.1.0" }
        }
      });
      continue;
    }
    if (msg.method === "notifications/initialized" || msg.method === "initialized") {
      continue;
    }
    if (msg.method === "tools/list") {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: { tools: Object.keys(TOOLS).map(toolSchema) }
      });
      continue;
    }
    if (msg.method === "tools/call") {
      const name = msg.params?.name;
      const args = msg.params?.arguments ?? {};
      if (!TOOLS[name]) {
        send({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: `Unknown tool ${name}` } });
        continue;
      }
      if (!args.cwd) {
        send({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            isError: true,
            content: [{ type: "text", text: "cwd is required so jobs stay in the project, not the plugin cache." }],
            structuredContent: { error: "cwd required" }
          }
        });
        continue;
      }
      const ran = await runCompanion(buildArgs(name, args), args.cwd);
      let structured = null;
      try {
        structured = JSON.parse(ran.stdout);
      } catch {
        structured = { raw: ran.stdout, stderr: ran.stderr, code: ran.code };
      }
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          isError: ran.code !== 0,
          content: [{ type: "text", text: ran.stdout || ran.stderr || `exit ${ran.code}` }],
          structuredContent: structured
        }
      });
      continue;
    }
    if (msg.id !== undefined) {
      send({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: `Unknown method ${msg.method}` } });
    }
  }
});
