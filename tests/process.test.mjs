import assert from "node:assert/strict";
import { test } from "node:test";
import { spawn } from "node:child_process";
import {
  describePid,
  isPidAlive,
  isRecordedPidAlive,
  isRunnablePid,
  isZombieState,
  terminateProcessTree,
  terminateRecordedProcessTree
} from "../plugins/dsh/scripts/lib/process.mjs";

function spawnReady(script) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["-e", script], { stdio: ["ignore", "pipe", "inherit"] });
    let out = "";
    child.stdout.on("data", (chunk) => {
      out += String(chunk);
      if (out.includes("ready")) {
        resolve(child);
      }
    });
    child.on("error", reject);
    child.on("exit", () => reject(new Date() && new Error("child exited before signalling ready")));
  });
}

test("zombie process states are treated as not alive", () => {
  assert.equal(isZombieState("Z"), true);
  assert.equal(isZombieState("Z+"), true);
  assert.equal(isZombieState("ZN"), true);
  assert.equal(isZombieState("Ss"), false);
  assert.equal(isZombieState("R"), false);
});

test("terminateProcessTree SIGKILLs a SIGTERM-ignoring process", async () => {
  const child = await spawnReady(
    "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000); console.log('ready');"
  );
  child.on("exit", () => {});
  const { survivors } = await terminateProcessTree(child.pid, { graceMs: 300 });
  assert.equal(survivors.length, 0);
  assert.equal(isRunnablePid(child.pid), false);
});

test("terminateProcessTree kills descendants too", async () => {
  const script = `
    const { spawn } = require('node:child_process');
    const kid = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000);'], { stdio: 'ignore' });
    setInterval(() => {}, 1000);
    console.log('kid=' + kid.pid);
    console.log('ready');
  `;
  const parent = spawn(process.execPath, ["-e", script], { stdio: ["ignore", "pipe", "inherit"] });
  parent.on("exit", () => {});
  const grandchildPid = await new Promise((resolve, reject) => {
    let out = "";
    parent.stdout.on("data", (chunk) => {
      out += String(chunk);
      const match = out.match(/kid=(\d+)/);
      if (match) {
        resolve(Number(match[1]));
      }
    });
    parent.on("error", reject);
  });

  await terminateProcessTree(parent.pid, { graceMs: 1000 });
  assert.equal(isRunnablePid(parent.pid), false);
  assert.equal(isRunnablePid(grandchildPid), false);
});

test("terminateProcessTree tolerates bogus pids", async () => {
  assert.deepEqual(await terminateProcessTree(null), { pids: [], survivors: [] });
  assert.deepEqual(await terminateProcessTree(-5), { pids: [], survivors: [] });
});

test("terminateRecordedProcessTree skips a pid whose start time does not match", async () => {
  const child = await spawnReady("setInterval(() => {}, 1000); console.log('ready');");
  child.on("exit", () => {});
  const identity = describePid(child.pid);
  assert.equal(isRecordedPidAlive(identity.pid, identity.startTime), true);
  const skipped = await terminateRecordedProcessTree(identity.pid, "some-other-start");
  assert.equal(skipped.skipped, true);
  assert.equal(isPidAlive(child.pid), true);
  await terminateProcessTree(child.pid);
});
