import test from "node:test";
import assert from "node:assert/strict";
import {
  applyCompletePersona,
  filterAssembledTools,
  isPromoted,
  BOOTSTRAP_TOOLS
} from "../plugins/dsh/scripts/lib/tool-bootstrap.mjs";

test("bootstrap keeps only the two tools until promotion", () => {
  const assembled = {
    tools: [{ name: "bash" }, { name: "str_replace_editor" }, { name: "web_search" }],
    sections: []
  };
  const filtered = filterAssembledTools(assembled, BOOTSTRAP_TOOLS);
  assert.deepEqual(
    filtered.tools.map((tool) => tool.name),
    ["bash", "str_replace_editor"]
  );
});

test("promotion happens on tool/call or assistant/message", () => {
  assert.equal(isPromoted([]), false);
  assert.equal(isPromoted([{ type: "tool/call" }]), true);
  assert.equal(isPromoted([{ type: "assistant/message" }]), true);
  assert.equal(isPromoted([{ type: "other" }]), false);
});

test("complete persona replaces assembled sections", () => {
  const next = applyCompletePersona({ sections: [{ name: "old" }] }, "persona");
  assert.equal(next.sections[0].complete, true);
  assert.equal(next.sections[0].text, "persona");
});
