import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { isolatedEnv, makeTempDir, withEnv } from "./helpers.mjs";
import { acquireSetupLock } from "../plugins/dsh/scripts/lib/setup-lock.mjs";
import { resolveDshHome, resolveSetupLockPath } from "../plugins/dsh/scripts/lib/paths.mjs";

test("setup lock mkdir happens before realpath on a missing DSH_HOME", async () => {
  const dir = makeTempDir();
  const env = isolatedEnv(dir);
  const home = env.DSH_HOME;
  assert.equal(fs.existsSync(home), false);
  await withEnv(env, async () => {
    const resolved = resolveDshHome(env);
    assert.equal(fs.existsSync(resolved), true);
    assert.equal(fs.statSync(resolved).mode & 0o777, 0o700);
    const lock = acquireSetupLock(env);
    assert.equal(fs.existsSync(resolveSetupLockPath(env)), true);
    lock.release();
  });
});

test("two different state roots serialize on the same DSH_HOME", async () => {
  const dir = makeTempDir();
  const sharedHome = path.join(dir, "dsh-home");
  const envA = { ...isolatedEnv(path.join(dir, "a")), DSH_HOME: sharedHome };
  const envB = { ...isolatedEnv(path.join(dir, "b")), DSH_HOME: sharedHome };

  const holder = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
      import { acquireSetupLock } from ${JSON.stringify(new URL("../plugins/dsh/scripts/lib/setup-lock.mjs", import.meta.url).href)};
      const held = acquireSetupLock(process.env);
      process.stdout.write("ready\\n");
      process.stdin.once("data", () => {
        held.release();
        process.exit(0);
      });
      `
    ],
    { env: { ...process.env, ...envA }, stdio: ["pipe", "pipe", "pipe"] }
  );

  await new Promise((resolve, reject) => {
    holder.stdout.on("data", (chunk) => {
      if (String(chunk).includes("ready")) {
        resolve();
      }
    });
    holder.on("error", reject);
    holder.stderr.on("data", (chunk) => reject(new Error(String(chunk))));
  });

  await withEnv(envB, async () => {
    const started = Date.now();
    let blocked = false;
    try {
      acquireSetupLock(envB, { retries: 4, retryMs: 40 });
    } catch (error) {
      blocked = /Timed out acquiring setup lock/.test(error.message);
    }
    assert.equal(blocked, true);
    assert.ok(Date.now() - started < 2000);
  });

  holder.stdin.write("release\n");
  await new Promise((resolve) => holder.on("exit", resolve));

  await withEnv(envB, async () => {
    const lock = acquireSetupLock(envB, { retries: 20, retryMs: 20 });
    lock.release();
  });
});
