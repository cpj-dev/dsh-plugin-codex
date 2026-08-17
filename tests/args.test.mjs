import test from "node:test";
import assert from "node:assert/strict";
import { parseArgs, splitRawArgumentString } from "../plugins/dsh/scripts/lib/args.mjs";
import { normalizeMode, resolveMode } from "../plugins/dsh/scripts/lib/dsh.mjs";

test("splitRawArgumentString honors quotes", () => {
  assert.deepEqual(splitRawArgumentString(`review --base main "fix the bug"`), [
    "review",
    "--base",
    "main",
    "fix the bug"
  ]);
});

test("parseArgs collects unknown flags", () => {
  const parsed = parseArgs(["--write", "--wat", "hello"], {
    booleanOptions: ["write"]
  });
  assert.equal(parsed.options.write, true);
  assert.deepEqual(parsed.positionals, ["hello"]);
  assert.deepEqual(parsed.unknown, ["--wat"]);
});

test("normalizeMode rejects garbage", () => {
  assert.equal(normalizeMode("standard"), "standard");
  assert.throws(() => normalizeMode("yolo"));
});

test("resolveMode order is flag > env > config > default", () => {
  assert.equal(resolveMode({ flag: "minimal", env: { DSH_CODEX_MODE: "standard" } }), "minimal");
  assert.equal(resolveMode({ env: { DSH_CODEX_MODE: "anchored-standard" } }), "anchored-standard");
  assert.equal(resolveMode({ config: { defaultMode: "minimal" }, env: {} }), "minimal");
  assert.equal(resolveMode({ env: {}, config: {} }), "standard");
});
