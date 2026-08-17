import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolatedEnv, makeTempDir, writeExecutable } from "./helpers.mjs";
import {
  commitRuntimeConfig,
  describeAmbientBinaryMismatch,
  getCommittedRuntimeRef,
  resolveRunBinary
} from "../plugins/dsh/scripts/lib/runtime-config.mjs";
import { buildModeOverlayYaml, MINIMAL_MODE_DISABLED_ROWS } from "../plugins/dsh/scripts/lib/dsh.mjs";

test("run binary ignores ambient DSH_BINARY once runtimeRef is committed", () => {
  const dir = makeTempDir();
  const env = isolatedEnv(dir);
  const committed = writeExecutable(path.join(dir, "committed-dsh"), "#!/bin/sh\necho committed\n");
  const ambient = writeExecutable(path.join(dir, "ambient-dsh"), "#!/bin/sh\necho ambient\n");
  commitRuntimeConfig(
    {
      runtimeRef: {
        executablePath: committed,
        installId: "i1",
        profileName: "dsh-codex-test",
        sdkProfileVersion: "npm:0.1.0-rc.6",
        profileDigest: "abc",
        source: "npm"
      }
    },
    env
  );
  env.DSH_BINARY = ambient;
  const resolved = resolveRunBinary(env);
  assert.equal(resolved.binary, committed);
  const mismatch = describeAmbientBinaryMismatch(env);
  assert.ok(mismatch);
  assert.match(mismatch.detail, /differs from committed/);
  assert.equal(getCommittedRuntimeRef(env).executablePath, committed);
});

test("unattended overlay pins sandbox to the requested permission mode", async () => {
  const { buildUnattendedOverlayYaml } = await import("../plugins/dsh/scripts/lib/dsh.mjs");
  const yaml = buildUnattendedOverlayYaml("read-only");
  assert.match(yaml, /sandbox: 'read-only'/);
  assert.match(yaml, /approval: never/);
  assert.match(yaml, /defaultPreset: unattended/);
  const write = buildUnattendedOverlayYaml("workspace-write");
  assert.match(write, /sandbox: 'workspace-write'/);
});

test("standard mode overlay is null; minimal disables extra tools", () => {
  assert.equal(buildModeOverlayYaml("standard"), null);
  const yaml = buildModeOverlayYaml("minimal");
  assert.match(yaml, /enableRunInBackground: false/);
  for (const id of MINIMAL_MODE_DISABLED_ROWS.slice(0, 3)) {
    assert.match(yaml, new RegExp(`id: ${id}`));
  }
  const anchored = buildModeOverlayYaml("anchored-standard");
  assert.doesNotMatch(anchored, /id: tool-web\n {2}disabled: true/);
  assert.match(anchored, /dsh-codex-tool-bootstrap|tool-bootstrap/);
});
