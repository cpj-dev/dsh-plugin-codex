import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const SNAPSHOT_FILE_ENV = "DSH_CODEX_SNAPSHOT_FILE";

function stableStringify(value) {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
}

export function hashToolSchema(tool) {
  const slice = {
    name: tool?.name ?? null,
    description: tool?.description ?? tool?.schema?.description ?? null,
    parameters: tool?.parameters ?? tool?.inputSchema ?? tool?.schema ?? null
  };
  return createHash("sha256").update(stableStringify(slice)).digest("hex").slice(0, 16);
}

function sectionText(section) {
  if (!section || typeof section !== "object") {
    return "";
  }
  const text = section.text ?? section.content ?? "";
  return typeof text === "string" ? text : "";
}

function toolName(tool) {
  return typeof tool?.name === "string" ? tool.name : "";
}

function collectSourceKinds(assembled, request, messages) {
  const kinds = [];
  const bags = [assembled?.contexts, assembled?.messages, request?.messages, request?.contexts, messages];
  for (const bag of bags) {
    if (!Array.isArray(bag)) {
      continue;
    }
    for (const item of bag) {
      const kind = item?.source?.kind;
      if (typeof kind === "string" && kind.length > 0 && kind !== "user") {
        kinds.push(kind);
      }
    }
  }
  return [...new Set(kinds)];
}

export function snapshotFromAssembleAndRequest({
  assembled = null,
  request = null,
  messages = null,
  turn = 1,
  promoted = null,
  source = "assemble"
} = {}) {
  const tools = Array.isArray(request?.tools)
    ? request.tools
    : Array.isArray(assembled?.tools)
      ? assembled.tools
      : [];
  const sections = Array.isArray(assembled?.sections) ? assembled.sections : [];
  return {
    turn,
    promoted,
    source,
    systemTexts: sections.map(sectionText).filter((text) => text.length > 0),
    toolNames: tools.map(toolName).filter((name) => name.length > 0),
    toolSchemaHashes: tools.map(hashToolSchema),
    contextSourceKinds: collectSourceKinds(assembled, request, messages),
    maxTokens: request?.maxTokens ?? request?.config?.maxTokens ?? null,
    model: request?.model ?? request?.config?.model ?? assembled?.model ?? null,
    reasoningEffort: request?.reasoningEffort ?? request?.config?.reasoningEffort ?? null
  };
}

export function appendSnapshot(filePath, snapshot) {
  const dest = String(filePath ?? "").trim();
  if (!dest) {
    return;
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.appendFileSync(dest, `${JSON.stringify(snapshot)}\n`, "utf8");
}
