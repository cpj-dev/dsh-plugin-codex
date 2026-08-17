import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { spawn } from "node:child_process";
import { REPO_ROOT } from "./helpers.mjs";

const SERVER = path.join(REPO_ROOT, "plugins/dsh/scripts/mcp/server.mjs");

function rpc(child, message) {
  return new Promise((resolve, reject) => {
    let buffer = "";
    const onData = (chunk) => {
      buffer += chunk;
      const idx = buffer.indexOf("\n");
      if (idx === -1) {
        return;
      }
      child.stdout.off("data", onData);
      try {
        resolve(JSON.parse(buffer.slice(0, idx)));
      } catch (error) {
        reject(error);
      }
    };
    child.stdout.on("data", onData);
    child.stdin.write(`${JSON.stringify(message)}\n`);
  });
}

test("MCP tools require cwd and advertise outputSchema", async () => {
  const child = spawn(process.execPath, [SERVER], { stdio: ["pipe", "pipe", "pipe"] });
  try {
    const listed = await rpc(child, { jsonrpc: "2.0", id: 1, method: "tools/list" });
    const names = listed.result.tools.map((tool) => tool.name);
    for (const name of [
      "dsh_check",
      "dsh_setup",
      "dsh_review",
      "dsh_critique",
      "dsh_run",
      "dsh_rescue",
      "dsh_status",
      "dsh_result",
      "dsh_cancel",
      "dsh_import"
    ]) {
      assert.ok(names.includes(name), name);
    }
    const check = listed.result.tools.find((tool) => tool.name === "dsh_check");
    assert.deepEqual(check.inputSchema.required, ["cwd"]);
    assert.equal(check.outputSchema.type, "object");
    assert.equal(check.annotations.readOnlyHint, true);
    const review = listed.result.tools.find((tool) => tool.name === "dsh_review");
    assert.equal(review.annotations.readOnlyHint, false);
    const cancel = listed.result.tools.find((tool) => tool.name === "dsh_cancel");
    assert.equal(cancel.annotations.destructiveHint, true);

    const missing = await rpc(child, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "dsh_check", arguments: {} }
    });
    assert.equal(missing.result.isError, true);
    assert.match(missing.result.content[0].text, /cwd is required/);
  } finally {
    child.kill();
  }
});
