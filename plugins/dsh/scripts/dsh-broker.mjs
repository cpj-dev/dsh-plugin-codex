#!/usr/bin/env node
/**
 * Per-workspace broker: one dsh SDK runtime + unix socket.
 */

import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import process from "node:process";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";

import { parseArgs } from "./lib/args.mjs";
import {
  BROKER_BUSY_RPC_CODE,
  BROKER_POISONED_RPC_CODE,
  BROKER_STALE_SESSION_RPC_CODE,
  DEFAULT_BROKER_RUN_TIMEOUT_MS,
  brokerRequest,
  prepareBrokerSocketDir,
  safeUnlinkSocket
} from "./lib/broker-client.mjs";
import {
  DEFAULT_MODEL,
  DEFAULT_REASONING_EFFORT,
  normalizePermissionMode,
  normalizeReasoningEffort,
  resolveDshBinary,
  resolveMode,
  writeModelOverlay,
  writeModeOverlay,
  writeUnattendedOverlay
} from "./lib/dsh.mjs";
import { isPidAlive, readProcessStartTime, terminateProcessTree } from "./lib/process.mjs";
import { getCommittedRuntimeRef } from "./lib/runtime-config.mjs";
import { writeFileAtomic } from "./lib/fs.mjs";

const DEFAULT_PROVIDER = "deepseek-official";

class RuntimeClient {
  constructor({ cwd, provider, model, effort, permissionMode, binary, unattendedOverlay, effortOverlay, modeOverlay, mode, profileName }) {
    this.cwd = cwd;
    this.provider = provider;
    this.model = model;
    this.effort = effort ?? null;
    this.mode = mode ?? "standard";
    this.permissionMode = permissionMode;
    this.profileName = profileName ?? null;
    this.binary = binary;
    this.unattendedOverlay = unattendedOverlay ?? null;
    this.effortOverlay = effortOverlay ?? null;
    this.modeOverlay = modeOverlay ?? null;
    this.child = null;
    this.nextId = 1;
    this.pending = new Map();
    this.notificationListeners = new Set();
    this.initialized = null;
    this.stderrTail = [];
    this.generation = null;
  }

  start() {
    if (this.child) {
      return;
    }
    const ref = getCommittedRuntimeRef();
    const profileName = this.profileName || ref?.profileName;
    if (!profileName) {
      throw new Error("No committed runtimeRef.profileName. Run $dsh:setup.");
    }
    const args = ["--profile", profileName];
    if (this.unattendedOverlay) {
      args.push("--patch", this.unattendedOverlay);
    }
    if (this.modeOverlay) {
      args.push("--patch", this.modeOverlay);
    }
    if (this.effortOverlay) {
      args.push("--patch", this.effortOverlay);
    }
    const env = { ...process.env, DSH_PERMISSION_MODE: this.permissionMode };
    delete env.DSH_TOOLS_MODE;
    delete env.DSH_BINARY;
    this.child = spawn(this.binary, args, {
      cwd: this.cwd,
      env,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true
    });
    this.generation = randomUUID();
    this.child.on("error", (error) => {
      for (const { reject } of this.pending.values()) {
        reject(error);
      }
      this.pending.clear();
      this.child = null;
      this.initialized = null;
      this.generation = null;
    });
    this.child.stdout.setEncoding("utf8");
    this.child.stderr.setEncoding("utf8");

    let buffer = "";
    this.child.stdout.on("data", (chunk) => {
      buffer += chunk;
      let index = buffer.indexOf("\n");
      while (index !== -1) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        index = buffer.indexOf("\n");
        if (line.trim()) {
          this.onFrame(line);
        }
      }
    });
    this.child.stderr.on("data", (chunk) => {
      this.stderrTail.push(chunk);
      while (this.stderrTail.join("").length > 8192) {
        this.stderrTail.shift();
      }
    });
    this.child.on("close", () => {
      const error = new Error(`dsh runtime exited. stderr tail: ${this.stderrTail.join("").slice(-1000)}`);
      for (const { reject } of this.pending.values()) {
        reject(error);
      }
      this.pending.clear();
      this.child = null;
      this.initialized = null;
      this.generation = null;
    });
  }

  onFrame(line) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (message.id !== undefined && message.method === undefined) {
      const pending = this.pending.get(message.id);
      if (!pending) {
        return;
      }
      this.pending.delete(message.id);
      if (message.error) {
        pending.reject(new Error(`runtime error ${message.error.code}: ${message.error.message}`));
      } else {
        pending.resolve(message.result);
      }
      return;
    }
    if (message.method !== undefined && message.id === undefined) {
      for (const listener of this.notificationListeners) {
        listener(message);
      }
    }
  }

  request(method, params, { timeoutMs = 60_000 } = {}) {
    this.start();
    const id = this.nextId;
    this.nextId += 1;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`runtime request ${method} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        }
      });
      this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  }

  async ensureInitialized() {
    if (!this.initialized) {
      this.initialized = this.request("initialize", {
        cwd: this.cwd,
        provider: this.provider,
        model: this.model
      }).catch((error) => {
        this.initialized = null;
        throw error;
      });
    }
    return this.initialized;
  }

  subscribe(listener) {
    this.notificationListeners.add(listener);
    return () => this.notificationListeners.delete(listener);
  }

  async run(sessionId, promptText, { timeoutMs = DEFAULT_BROKER_RUN_TIMEOUT_MS } = {}) {
    await this.ensureInitialized();
    const events = [];
    let settle;
    const done = new Promise((resolve, reject) => {
      settle = { resolve, reject };
    });
    const timer = setTimeout(() => {
      const error = new Error(`run on session ${sessionId} timed out after ${timeoutMs}ms`);
      error.timedOut = true;
      settle.reject(error);
    }, timeoutMs);

    let received = false;
    let messageId = null;
    const pending = [];

    const consume = (notification) => {
      const { method, params } = notification;
      if (method === "session.event" && params?.sessionId === sessionId) {
        const event = params.event;
        if (!received) {
          if (
            event?.type === "agent/inbox/spliced" &&
            Array.isArray(event?.data?.inserted) &&
            event.data.inserted.some((msg) => msg?.id === messageId)
          ) {
            received = true;
          } else {
            return;
          }
        }
        events.push(event);
        return;
      }
      if (received && method === "session.status" && params?.sessionId === sessionId && params?.status === "idle") {
        settle.resolve();
      }
    };

    const unsubscribe = this.subscribe((notification) => {
      if (messageId === null) {
        pending.push(notification);
        return;
      }
      consume(notification);
    });

    try {
      const receipt = await this.request("session/prompt", {
        sessionId,
        contentBlocks: [{ type: "text", text: promptText }]
      });
      messageId = receipt.messageId;
      for (const notification of pending.splice(0)) {
        consume(notification);
      }
      await done;
    } finally {
      clearTimeout(timer);
      unsubscribe();
    }

    return { sessionId, finalResponse: finalResponse(events), eventCount: events.length, generation: this.generation };
  }

  async shutdown() {
    if (!this.child) {
      return;
    }
    try {
      await this.request("shutdown", undefined, { timeoutMs: 3000 });
    } catch {
      // force
    }
    if (this.child) {
      this.child.kill("SIGTERM");
    }
  }
}

function finalResponse(events) {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event?.type !== "assistant/message") {
      continue;
    }
    const content = event?.data?.message?.content;
    if (!Array.isArray(content)) {
      return "";
    }
    return content
      .filter((block) => block?.type === "text" && typeof block.text === "string")
      .map((block) => block.text)
      .join("");
  }
  return "";
}

function send(socket, message) {
  if (!socket.destroyed) {
    socket.write(`${JSON.stringify(message)}\n`);
  }
}

async function killRuntimeTree(runtime) {
  const pid = runtime.child?.pid;
  if (!pid) {
    runtime.generation = null;
    return { survivors: [] };
  }
  const { survivors } = await terminateProcessTree(pid);
  runtime.generation = null;
  runtime.initialized = null;
  return { survivors };
}

async function main() {
  const [subcommand, ...argv] = process.argv.slice(2);
  if (subcommand !== "serve") {
    throw new Error(
      "Usage: node dsh-broker.mjs serve --cwd <workspace> --state-dir <dir> --socket <path> [--provider] [--model] [--effort] [--permission-mode] [--mode] [--profile-name]"
    );
  }
  const { options } = parseArgs(argv, {
    valueOptions: ["cwd", "state-dir", "socket", "provider", "model", "effort", "mode", "permission-mode", "profile-name"]
  });
  const cwd = options.cwd ? path.resolve(options.cwd) : process.cwd();
  const stateDir = options["state-dir"] ? path.resolve(options["state-dir"]) : null;
  if (!stateDir || !options.socket) {
    throw new Error("Missing required --state-dir or --socket.");
  }
  prepareBrokerSocketDir();
  const brokerDir = path.join(stateDir, "broker");
  fs.mkdirSync(brokerDir, { recursive: true, mode: 0o700 });
  const socketPath = options.socket;
  const pidFile = path.join(brokerDir, "broker.pid");
  const infoFile = path.join(brokerDir, "broker.json");

  if (fs.existsSync(socketPath)) {
    const answered = await brokerRequest(socketPath, "status", {}, { timeoutMs: 1000 }).catch(() => null);
    if (answered) {
      process.stderr.write(`broker already running for this workspace (pid ${answered.pid}); exiting\n`);
      process.exit(1);
    }
    let recordedPid = null;
    try {
      recordedPid = Number(fs.readFileSync(pidFile, "utf8").trim()) || null;
    } catch {
      // none
    }
    if (recordedPid && recordedPid !== process.pid && isPidAlive(recordedPid)) {
      process.stderr.write(`stale socket but broker pid ${recordedPid} is alive; refusing takeover\n`);
      process.exit(1);
    }
    safeUnlinkSocket(socketPath);
  }

  const runtimePermissionMode = normalizePermissionMode(options["permission-mode"]) ?? "workspace-write";
  const runtimeEffort =
    normalizeReasoningEffort(options.effort || process.env.DSH_CODEX_EFFORT || null) ?? DEFAULT_REASONING_EFFORT;
  const runtimeMode = resolveMode({ flag: options.mode || null });
  const runtime = new RuntimeClient({
    cwd,
    provider: options.provider || process.env.DSH_CODEX_PROVIDER || DEFAULT_PROVIDER,
    model: options.model || process.env.DSH_CODEX_MODEL || DEFAULT_MODEL,
    effort: runtimeEffort,
    mode: runtimeMode,
    permissionMode: runtimePermissionMode,
    binary: resolveDshBinary(),
    profileName: options["profile-name"] || null,
    unattendedOverlay: writeUnattendedOverlay(stateDir, runtimePermissionMode),
    effortOverlay: writeModelOverlay(stateDir, { effort: runtimeEffort }),
    modeOverlay: writeModeOverlay(stateDir, runtimeMode)
  });

  let activeRun = null;
  let lastSessionId = null;
  let poisoned = false;
  let survivorPids = [];

  const writeInfo = () => {
    writeFileAtomic(
      infoFile,
      JSON.stringify(
        {
          pid: process.pid,
          processStartTime: readProcessStartTime(process.pid),
          socketPath,
          cwd,
          provider: runtime.provider,
          model: runtime.model,
          effort: runtime.effort,
          mode: runtime.mode,
          permissionMode: runtime.permissionMode,
          lastSessionId,
          runtimeGeneration: runtime.generation,
          runtimeRef: getCommittedRuntimeRef(),
          poisoned,
          survivorPids,
          startedAt: new Date().toISOString()
        },
        null,
        2
      )
    );
  };

  async function shutdown(server) {
    await runtime.shutdown().catch(() => {});
    await new Promise((resolve) => server.close(resolve));
    try {
      safeUnlinkSocket(socketPath);
    } catch {
      // ignore
    }
    try {
      if (Number(fs.readFileSync(pidFile, "utf8").trim()) === process.pid) {
        fs.unlinkSync(pidFile);
      }
    } catch {
      // ignore
    }
  }

  const server = net.createServer((socket) => {
    socket.setEncoding("utf8");
    let buffer = "";
    socket.on("data", async (chunk) => {
      buffer += chunk;
      let index = buffer.indexOf("\n");
      while (index !== -1) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        index = buffer.indexOf("\n");
        if (!line.trim()) {
          continue;
        }
        let message;
        try {
          message = JSON.parse(line);
        } catch (error) {
          send(socket, { id: null, error: { code: -32700, message: `Invalid JSON: ${error.message}` } });
          continue;
        }
        if (message.id === undefined) {
          continue;
        }

        if (message.method === "status") {
          send(socket, {
            id: message.id,
            result: {
              pid: process.pid,
              runtimeAlive: Boolean(runtime.child),
              busy: Boolean(activeRun),
              lastSessionId,
              generation: runtime.generation,
              provider: runtime.provider,
              model: runtime.model,
              effort: runtime.effort,
              mode: runtime.mode,
              permissionMode: runtime.permissionMode,
              poisoned,
              survivorPids
            }
          });
          continue;
        }

        if (message.method === "broker/shutdown") {
          send(socket, { id: message.id, result: {} });
          await shutdown(server);
          process.exit(0);
        }

        if (message.method === "run") {
          const params = message.params ?? {};
          if (poisoned) {
            send(socket, {
              id: message.id,
              error: {
                code: BROKER_POISONED_RPC_CODE,
                message: `Broker is poisoned; survivor pids: ${survivorPids.join(", ") || "unknown"}`
              }
            });
            continue;
          }
          if (params.expectedGeneration && (!runtime.child || runtime.generation !== params.expectedGeneration)) {
            send(socket, {
              id: message.id,
              error: {
                code: BROKER_STALE_SESSION_RPC_CODE,
                message: "The requested dsh session predates the current runtime; its context no longer exists."
              }
            });
            continue;
          }
          if (activeRun) {
            send(socket, {
              id: message.id,
              error: { code: BROKER_BUSY_RPC_CODE, message: "The shared DSH broker is busy with another run." }
            });
            continue;
          }
          const sessionId = params.sessionId || `codex-${randomUUID()}`;
          const requestedTimeout = Number(params.timeoutMs);
          const timeoutMs =
            Number.isFinite(requestedTimeout) && requestedTimeout > 0 ? requestedTimeout : DEFAULT_BROKER_RUN_TIMEOUT_MS;
          activeRun = { sessionId, startedAt: Date.now() };
          try {
            const result = await runtime.run(sessionId, String(params.prompt ?? ""), { timeoutMs });
            lastSessionId = result.sessionId;
            send(socket, { id: message.id, result });
          } catch (error) {
            if (error?.timedOut) {
              const { survivors } = await killRuntimeTree(runtime);
              if (survivors.length > 0) {
                poisoned = true;
                survivorPids = survivors;
                writeInfo();
                send(socket, {
                  id: message.id,
                  error: {
                    code: BROKER_POISONED_RPC_CODE,
                    message: `Turn timed out and the runtime tree still has survivors: ${survivors.join(", ")}`
                  }
                });
              } else {
                writeInfo();
                send(socket, {
                  id: message.id,
                  error: { code: -32004, message: error.message }
                });
              }
            } else {
              send(socket, {
                id: message.id,
                error: { code: -32000, message: error.message }
              });
            }
          } finally {
            activeRun = null;
            writeInfo();
          }
          continue;
        }

        send(socket, { id: message.id, error: { code: -32601, message: `Unknown method ${message.method}` } });
      }
    });
  });

  await new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(socketPath, () => {
      try {
        fs.chmodSync(socketPath, 0o600);
      } catch {
        // ignore
      }
      writeFileAtomic(pidFile, `${process.pid}\n`);
      writeInfo();
      resolve();
    });
  });

  const onSignal = async () => {
    await shutdown(server);
    process.exit(0);
  };
  process.on("SIGTERM", onSignal);
  process.on("SIGINT", onSignal);
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exit(1);
});
