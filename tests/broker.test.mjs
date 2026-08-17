import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { isolatedEnv, makeTempDir, withEnv, writeExecutable } from "./helpers.mjs";
import {
  brokerRequest,
  ensureBroker,
  getBrokerStatus,
  prepareBrokerSocketDir,
  safeUnlinkSocket,
  stopBroker
} from "../plugins/dsh/scripts/lib/broker-client.mjs";
import { commitRuntimeConfig } from "../plugins/dsh/scripts/lib/runtime-config.mjs";
import { resolveBrokerSocketPath } from "../plugins/dsh/scripts/lib/paths.mjs";

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const RUNTIME = path.join(TESTS_DIR, "fake-sdk-runtime.mjs");

function writeFakeRuntimeWrapper(dir) {
  const wrapper = path.join(dir, "dsh");
  writeExecutable(
    wrapper,
    `#!/bin/sh
printf '%s\\n' "$@" > "${dir}/runtime-argv.txt"
exec "${process.execPath}" "${RUNTIME}"
`
  );
  return wrapper;
}

function commitFakeRuntime(env, wrapper) {
  commitRuntimeConfig(
    {
      runtimeRef: {
        executablePath: wrapper,
        installId: "test-install",
        profileName: "dsh-codex-test-profile",
        sdkProfileVersion: "npm:0.1.0-rc.6",
        profileDigest: "abc",
        source: "npm"
      }
    },
    env
  );
}

test("broker multi-turn, mode lock, and shutdown", async () => {
  const dir = makeTempDir();
  const env = isolatedEnv(dir);
  const workspace = path.join(dir, "ws");
  fs.mkdirSync(workspace);
  const wrapper = writeFakeRuntimeWrapper(path.join(dir, "bin"));
  fs.mkdirSync(env.TMPDIR, { recursive: true });

  await withEnv({ ...env, DEEPSEEK_API_KEY: "k" }, async () => {
    commitFakeRuntime(env, wrapper);
    const socketPath = await ensureBroker(workspace, { permissionMode: "read-only" });
    const first = await brokerRequest(socketPath, "run", { prompt: "hello" }, { timeoutMs: 10_000 });
    assert.ok(first.sessionId.startsWith("codex-"));
    assert.equal(first.finalResponse, "turn 1: hello");

    const second = await brokerRequest(
      socketPath,
      "run",
      { sessionId: first.sessionId, prompt: "again" },
      { timeoutMs: 10_000 }
    );
    assert.equal(second.sessionId, first.sessionId);
    assert.equal(second.finalResponse, "turn 2: again");

    const status = await getBrokerStatus(workspace);
    assert.equal(status.mode, "standard");
    assert.equal(status.model, "deepseek-v4-pro");

    await assert.rejects(
      () => ensureBroker(workspace, { permissionMode: "read-only", mode: "minimal" }),
      /runs mode standard.*resolved mode minimal.*\$dsh:cancel --broker/s
    );

    await assert.rejects(
      () => ensureBroker(workspace, { permissionMode: "workspace-write" }),
      /runs permission read-only.*resolved permission workspace-write/s
    );
    await assert.rejects(
      () => ensureBroker(workspace, { permissionMode: "read-only", model: "other-model" }),
      /runs model deepseek-v4-pro.*resolved model other-model/s
    );

    assert.equal(await stopBroker(workspace), true);
    assert.equal(await getBrokerStatus(workspace), null);
  });
});

test("a timeout that kills the tree leaves the broker free for the next run", async () => {
  const dir = makeTempDir();
  const env = isolatedEnv(dir);
  const workspace = path.join(dir, "ws-timeout");
  fs.mkdirSync(workspace);
  const wrapper = writeFakeRuntimeWrapper(path.join(dir, "bin"));
  fs.mkdirSync(env.TMPDIR, { recursive: true });

  await withEnv({ ...env, DEEPSEEK_API_KEY: "k" }, async () => {
    commitFakeRuntime(env, wrapper);
    const socketPath = await ensureBroker(workspace, { permissionMode: "read-only" });
    await assert.rejects(
      () => brokerRequest(socketPath, "run", { prompt: "hang", timeoutMs: 300 }, { timeoutMs: 10_000 }),
      /timed out|survivors/i
    );
    const next = await brokerRequest(socketPath, "run", { prompt: "hello" }, { timeoutMs: 10_000 });
    assert.equal(next.finalResponse, "turn 1: hello");
    await stopBroker(workspace);
  });
});

test("stale generation resume is -32002", async () => {
  const dir = makeTempDir();
  const env = isolatedEnv(dir);
  const workspace = path.join(dir, "ws-gen");
  fs.mkdirSync(workspace);
  const wrapper = writeFakeRuntimeWrapper(path.join(dir, "bin"));
  fs.mkdirSync(env.TMPDIR, { recursive: true });

  await withEnv({ ...env, DEEPSEEK_API_KEY: "k" }, async () => {
    commitFakeRuntime(env, wrapper);
    const socketPath = await ensureBroker(workspace, { permissionMode: "read-only" });
    await assert.rejects(
      () =>
        brokerRequest(
          socketPath,
          "run",
          { sessionId: "codex-x", prompt: "hi", expectedGeneration: "bogus" },
          { timeoutMs: 5000 }
        ),
      (error) => error.rpcCode === -32002
    );
    await stopBroker(workspace);
  });
});

test("minimal-mode broker writes the overlay and refuses standard", async () => {
  const dir = makeTempDir();
  const env = isolatedEnv(dir);
  const workspace = path.join(dir, "ws-min");
  fs.mkdirSync(workspace);
  const binDir = path.join(dir, "bin");
  const wrapper = writeFakeRuntimeWrapper(binDir);
  fs.mkdirSync(env.TMPDIR, { recursive: true });

  await withEnv({ ...env, DEEPSEEK_API_KEY: "k" }, async () => {
    commitFakeRuntime(env, wrapper);
    const socketPath = await ensureBroker(workspace, { permissionMode: "read-only", mode: "minimal" });
    await brokerRequest(socketPath, "run", { prompt: "hello" }, { timeoutMs: 10_000 });
    const argv = fs.readFileSync(path.join(binDir, "runtime-argv.txt"), "utf8");
    assert.match(argv, /mode-minimal\.yml/);
    const patchLine = argv.split("\n").find((line) => line.endsWith("mode-minimal.yml"));
    assert.match(fs.readFileSync(patchLine, "utf8"), /enableRunInBackground: false/);
    await assert.rejects(
      () => ensureBroker(workspace, { permissionMode: "read-only", mode: "standard" }),
      /runs mode minimal.*resolved mode standard/s
    );
    await stopBroker(workspace);
  });
});

test("socket helper refuses to unlink a regular file", async () => {
  const dir = makeTempDir();
  const env = isolatedEnv(dir);
  await withEnv(env, async () => {
    prepareBrokerSocketDir(env);
    const socketPath = resolveBrokerSocketPath(dir, env);
    fs.mkdirSync(path.dirname(socketPath), { recursive: true });
    fs.writeFileSync(socketPath, "not a socket");
    assert.throws(() => safeUnlinkSocket(socketPath), /not a socket/);
    assert.equal(fs.existsSync(socketPath), true);
  });
});
