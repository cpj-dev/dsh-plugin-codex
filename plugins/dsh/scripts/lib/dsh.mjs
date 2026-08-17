/**
 * DSH driver. Facts: docs/dsh-compat.md against @deepseek-ai/dsh@0.1.0-rc.6
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { readJsonFile } from "./fs.mjs";
import { binaryAvailable, runCommand, terminateProcessTree } from "./process.mjs";
import { getCommittedRuntimeRef, resolveRunBinary } from "./runtime-config.mjs";
import { expandDshHome } from "./paths.mjs";

export const DEFAULT_CONTINUE_PROMPT =
  "Continue from the current session state. Pick the next highest-value step and follow through until the task is resolved.";

const DEFAULT_BINARY = "dsh";
const BINARY_ENV = "DSH_BINARY";
const PERMISSION_MODE_ENV = "DSH_PERMISSION_MODE";
const VALID_PERMISSION_MODES = new Set(["read-only", "workspace-write", "danger-full-access"]);
const VALID_EFFORTS = new Set(["low", "medium", "high", "max"]);
export const SUPPORTED_MODES = ["standard", "minimal", "anchored-standard"];
const VALID_MODES = new Set(SUPPORTED_MODES);
const MODE_ENV = "DSH_CODEX_MODE";
const ANCHORED_MODE = "anchored-standard";
const BOOTSTRAP_PLUGIN_FILES = ["tool-bootstrap.mjs", "request-snapshot.mjs"];
const TOOLS_MODE_ENV = "DSH_TOOLS_MODE";

export const DEFAULT_MODE = "standard";
export const DEFAULT_MODEL = "deepseek-v4-pro";
export const DEFAULT_REASONING_EFFORT = "max";
export const HARNESS_CLI_PACKAGE = "@deepseek-ai/dsh";
export const HARNESS_SDK_JSONRPC_PACKAGE = "@deepseek-ai/dsh-sdk-jsonrpc-server";
export const HARNESS_NPM_VERSION = "0.1.0-rc.6";
export const HARNESS_NODE_FLOOR = "22.19.0";
export const HARNESS_SDK_JSONRPC_PEER_SPECS = [
  `@deepseek-ai/dsh-agent@${HARNESS_NPM_VERSION}`,
  `@deepseek-ai/dsh-invariants@${HARNESS_NPM_VERSION}`,
  `@deepseek-ai/dsh-llm@${HARNESS_NPM_VERSION}`,
  `@deepseek-ai/dsh-llm-deepseek@${HARNESS_NPM_VERSION}`,
  `@deepseek-ai/dsh-scope@${HARNESS_NPM_VERSION}`,
  `@deepseek-ai/dsh-sdk-protocol@${HARNESS_NPM_VERSION}`,
  `@deepseek-ai/dsh-session@${HARNESS_NPM_VERSION}`,
  `@deepseek-ai/dsh-subagent@${HARNESS_NPM_VERSION}`,
  "@deepseek-ai/cordis@^4.0.1"
];

export function pinnedSdkServerSpec() {
  return `${HARNESS_SDK_JSONRPC_PACKAGE}@${HARNESS_NPM_VERSION}`;
}

export function pinnedSdkServerInstallSpecs() {
  return [pinnedSdkServerSpec(), ...HARNESS_SDK_JSONRPC_PEER_SPECS];
}

export function inspectHarnessCheckout(checkoutDir) {
  const root = path.resolve(String(checkoutDir ?? "").trim());
  const report = {
    root,
    valid: false,
    reason: null,
    version: null,
    commit: null,
    installed: false,
    built: false,
    binPath: path.join(root, "apps", "cli", "lib", "bin.js")
  };
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(root, "apps", "cli", "package.json"), "utf8"));
  } catch {
    report.reason = `not a DeepSeek Harness checkout (no readable apps/cli/package.json under ${root})`;
    return report;
  }
  if (manifest?.name !== HARNESS_CLI_PACKAGE) {
    report.reason = `apps/cli/package.json names "${manifest?.name}", expected "${HARNESS_CLI_PACKAGE}"`;
    return report;
  }
  report.valid = true;
  report.version = manifest.version ?? null;
  report.installed = fs.existsSync(path.join(root, "node_modules"));
  report.built = fs.existsSync(report.binPath);
  const head = runCommand("git", ["rev-parse", "HEAD"], { cwd: root });
  report.commit = head.status === 0 ? head.stdout.trim() : null;
  const libDir = path.join(root, "apps", "cli", "lib");
  report.libDigest = digestExistingTree(libDir);
  return report;
}

function digestExistingTree(dir) {
  if (!fs.existsSync(dir)) {
    return null;
  }
  const hash = createHash("sha256");
  const walk = (current) => {
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const next = path.join(current, entry.name);
      if (entry.isDirectory()) {
        walk(next);
      } else if (entry.isFile()) {
        hash.update(entry.name);
        try {
          hash.update(fs.readFileSync(next));
        } catch {
          // skip unreadable
        }
      }
    }
  };
  walk(dir);
  return hash.digest("hex");
}

export function nodeVersionSatisfiesHarness(version) {
  const match = String(version ?? "")
    .trim()
    .match(/^v?(\d+)\.(\d+)\.(\d+)/);
  if (!match) {
    return false;
  }
  const [major, minor] = [Number(match[1]), Number(match[2])];
  return major >= 24 || (major === 22 && minor >= 19);
}

export function selectHarnessNode(env = process.env) {
  if (nodeVersionSatisfiesHarness(process.version)) {
    return { command: process.execPath, version: process.version };
  }
  const probe = runCommand("node", ["--version"], { env });
  const version = probe.status === 0 ? probe.stdout.trim() : null;
  if (version && nodeVersionSatisfiesHarness(version)) {
    return { command: "node", version };
  }
  return null;
}

export function resolveNpmCliBin(prefix) {
  return path.join(prefix, "node_modules", "@deepseek-ai", "dsh", "lib", "bin.js");
}

export function installPinnedDshFromNpm(prefix, { actionsTaken = [] } = {}) {
  if (!binaryAvailable("npm", ["--version"]).available) {
    throw new Error(
      `Installing ${HARNESS_CLI_PACKAGE}@${HARNESS_NPM_VERSION} needs npm on PATH. Install Node, then rerun $dsh:setup.`
    );
  }
  fs.mkdirSync(prefix, { recursive: true, mode: 0o700 });
  const spec = `${HARNESS_CLI_PACKAGE}@${HARNESS_NPM_VERSION}`;
  process.stderr.write(`Installing ${spec} into ${prefix}...\n`);
  const result = spawnSync("npm", ["install", "--prefix", prefix, "--no-fund", "--no-audit", spec], {
    cwd: prefix,
    stdio: ["ignore", 2, 2],
    windowsHide: true
  });
  if ((result.status ?? 1) !== 0) {
    throw new Error(`npm install ${spec} failed (exit ${result.status}); see the output above.`);
  }
  const binPath = resolveNpmCliBin(prefix);
  if (!fs.existsSync(binPath)) {
    throw new Error(`npm install ${spec} succeeded but ${binPath} is missing.`);
  }
  actionsTaken.push(`Installed ${spec} into ${prefix}.`);
  return binPath;
}

export function resolveSetupCandidateBinary(env = process.env) {
  const override = env?.[BINARY_ENV];
  if (override && String(override).trim()) {
    return { binary: String(override).trim(), source: "env" };
  }
  const committed = resolveRunBinary(env);
  if (committed.binary) {
    return { binary: committed.binary, source: "runtimeRef" };
  }
  return { binary: DEFAULT_BINARY, source: "path" };
}

export function resolveDshBinary(env = process.env) {
  const committed = resolveRunBinary(env);
  if (committed.binary) {
    return committed.binary;
  }
  throw new Error("No committed runtimeRef. Run $dsh:setup.");
}

export function getDshAvailability(cwd, options = {}) {
  const env = options.env ?? process.env;
  const binary = options.binary ?? resolveRunBinary(env).binary;
  if (!binary) {
    return { available: false, detail: "no committed runtimeRef (run $dsh:setup)", binary: null };
  }
  const probe = binaryAvailable(binary, ["--version"], { cwd, env });
  return { ...probe, binary };
}

export function getDshAuthStatus(cwd, options = {}) {
  const env = options.env ?? process.env;
  if (env.DEEPSEEK_API_KEY && String(env.DEEPSEEK_API_KEY).trim()) {
    return { ok: true, detail: "DEEPSEEK_API_KEY present in environment", source: "env" };
  }
  const dshHome = expandDshHome(env);
  const managed = path.join(dshHome, ".credentials.yaml");
  if (fs.existsSync(managed)) {
    return { ok: true, detail: `managed credentials found (${managed})`, source: "credentials-file" };
  }
  for (const envFile of [path.join(cwd ?? process.cwd(), ".env"), path.join(os.homedir(), ".env")]) {
    try {
      if (/^\s*DEEPSEEK_API_KEY\s*=/m.test(fs.readFileSync(envFile, "utf8"))) {
        return { ok: true, detail: `DEEPSEEK_API_KEY found in ${envFile}`, source: ".env" };
      }
    } catch {
      // next
    }
  }
  return {
    ok: false,
    detail: "no DEEPSEEK_API_KEY in env, $DSH_HOME/.credentials.yaml, or .env files",
    source: null
  };
}

export function normalizePermissionMode(mode) {
  if (mode == null || mode === "") {
    return null;
  }
  const normalized = String(mode).trim();
  if (!VALID_PERMISSION_MODES.has(normalized)) {
    throw new Error(`Unsupported permission mode "${mode}". Use read-only, workspace-write, or danger-full-access.`);
  }
  return normalized;
}

export function normalizeReasoningEffort(effort) {
  if (effort == null || effort === "") {
    return null;
  }
  const normalized = String(effort).trim().toLowerCase();
  if (!VALID_EFFORTS.has(normalized)) {
    throw new Error(`Unsupported reasoning effort "${effort}". Use low, medium, high, or max.`);
  }
  return normalized;
}

export function normalizeMode(mode) {
  if (mode == null || mode === "") {
    return null;
  }
  const normalized = String(mode).trim().toLowerCase();
  if (!VALID_MODES.has(normalized)) {
    throw new Error(`Unsupported mode "${mode}". Use ${formatSupportedModes()}.`);
  }
  return normalized;
}

export function resolveMode({ flag = null, env = process.env, config = null } = {}) {
  const fromFlag = normalizeMode(flag);
  if (fromFlag) {
    return fromFlag;
  }
  const fromEnv = normalizeMode(env?.[MODE_ENV]);
  if (fromEnv) {
    return fromEnv;
  }
  const pluginConfig = config ?? {};
  try {
    const fromConfig = normalizeMode(pluginConfig.defaultMode);
    if (fromConfig) {
      return fromConfig;
    }
  } catch {
    // fall through
  }
  return DEFAULT_MODE;
}

export function formatSupportedModes() {
  return `${SUPPORTED_MODES.slice(0, -1).join(", ")}, or ${SUPPORTED_MODES.at(-1)}`;
}

function yamlQuote(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

export function resolveLibModulePath(filename) {
  return fileURLToPath(new URL(`./${filename}`, import.meta.url));
}

export function copyBootstrapModules(overlaysDir) {
  fs.mkdirSync(overlaysDir, { recursive: true, mode: 0o700 });
  for (const filename of BOOTSTRAP_PLUGIN_FILES) {
    fs.copyFileSync(resolveLibModulePath(filename), path.join(overlaysDir, filename));
  }
  return path.join(overlaysDir, "tool-bootstrap.mjs");
}

export function buildModelOverlayYaml({ model = null, provider = "deepseek-official", effort = null } = {}) {
  const sections = [];
  if (model) {
    sections.push(
      ["- id: agent-default-model", "  config:", `    provider: ${yamlQuote(provider)}`, `    model: ${yamlQuote(model)}`].join("\n")
    );
  }
  if (effort) {
    sections.push(
      ["- id: llm-deepseek", "  config:", "    thinking: enabled", `    reasoningEffort: ${yamlQuote(effort)}`].join("\n")
    );
  }
  if (sections.length === 0) {
    return null;
  }
  return `# generated by dsh-plugin-codex (per-run model selection)\n${sections.join("\n")}\n`;
}

export function buildUnattendedOverlayYaml(permissionMode) {
  const mode = normalizePermissionMode(permissionMode) ?? "read-only";
  return [
    "# generated by dsh-plugin-codex (unattended composition)",
    "- id: approval",
    "  config:",
    "    policy: never",
    "- id: permission",
    "  config:",
    "    presets:",
    "      unattended:",
    `        sandbox: ${yamlQuote(mode)}`,
    "        approval: never",
    "        name: unattended",
    `        description: ${yamlQuote("dsh-plugin-codex unattended run: sandbox fixed at launch, approvals disabled.")}`,
    "    defaultPreset: unattended",
    ""
  ].join("\n");
}

export function writeUnattendedOverlay(dir, permissionMode) {
  const mode = normalizePermissionMode(permissionMode) ?? "read-only";
  const overlaysDir = path.join(dir, "overlays");
  fs.mkdirSync(overlaysDir, { recursive: true, mode: 0o700 });
  const file = path.join(overlaysDir, `unattended-${mode}.yml`);
  fs.writeFileSync(file, buildUnattendedOverlayYaml(mode), { mode: 0o600 });
  return file;
}

export const MINIMAL_MODE_DISABLED_ROWS = [
  "tool-pwsh",
  "tool-jobs",
  "tool-fs",
  "tool-fs-search",
  "tool-skill",
  "tool-subagent-control",
  "tool-subagent-list-agents",
  "tool-subagent",
  "tool-subagent-fork",
  "tool-subagent-report",
  "tool-workflow",
  "tool-todo",
  "tool-goal",
  "tool-ralph",
  "tool-web",
  "skill",
  "skill-filesystem",
  "skill-badge",
  "subagent",
  "subagent-spawn-in-process",
  "subagent-fork-in-process",
  "workflow-worker-thread",
  "web",
  "web-search-deepseek",
  "goal",
  "goal-round-driver",
  "command-goal",
  "plan-mode",
  "agent-instructions",
  "repeat-tool-reminder",
  "user-questions"
];

export const MINIMAL_MODE_PERSONA = "You are a helpful software engineer assistant.";

function personaOverlayLines() {
  return [
    "- id: system-prompt",
    "  config:",
    `    persona: ${yamlQuote(MINIMAL_MODE_PERSONA)}`,
    "    includeHarnessIdentity: false",
    "    includeRuntimeContext: false"
  ];
}

function bootstrapInsertLines(modulePath) {
  return [
    "- insert:",
    "    - id: dsh-codex-tool-bootstrap",
    `      name: ${yamlQuote(modulePath)}`,
    "      config:",
    "        bootstrapTools: [bash, str_replace_editor]",
    "        promoteOn: either",
    "        suppressedContextSources: [agent-instructions, skill-catalog]",
    `        persona: ${yamlQuote(MINIMAL_MODE_PERSONA)}`
  ];
}

export function buildModeOverlayYaml(mode, { bootstrapModulePath = null } = {}) {
  const normalized = normalizeMode(mode) ?? DEFAULT_MODE;
  if (normalized === "standard") {
    return null;
  }
  const modulePath = bootstrapModulePath ?? resolveLibModulePath("tool-bootstrap.mjs");
  if (normalized === ANCHORED_MODE) {
    return [
      "# generated by dsh-plugin-codex (mode: anchored-standard)",
      ...personaOverlayLines(),
      ...bootstrapInsertLines(modulePath),
      ""
    ].join("\n");
  }
  const lines = [
    "# generated by dsh-plugin-codex (mode: minimal)",
    ...personaOverlayLines(),
    "- id: tool-bash",
    "  config:",
    "    enableRunInBackground: false"
  ];
  for (const id of MINIMAL_MODE_DISABLED_ROWS) {
    lines.push(`- id: ${id}`, "  disabled: true");
  }
  lines.push(...bootstrapInsertLines(modulePath));
  return `${lines.join("\n")}\n`;
}

export function writeModeOverlay(dir, mode) {
  const normalized = normalizeMode(mode) ?? DEFAULT_MODE;
  if (normalized === "standard") {
    return null;
  }
  const overlaysDir = path.join(dir, "overlays");
  fs.mkdirSync(overlaysDir, { recursive: true, mode: 0o700 });
  const bootstrapModulePath = copyBootstrapModules(overlaysDir);
  const yaml = buildModeOverlayYaml(normalized, { bootstrapModulePath });
  const file = path.join(overlaysDir, `mode-${normalized}.yml`);
  fs.writeFileSync(file, yaml, { mode: 0o600 });
  return file;
}

export function writeModelOverlay(stateDir, selection) {
  const yaml = buildModelOverlayYaml(selection);
  if (!yaml) {
    return null;
  }
  const dir = path.join(stateDir, "overlays");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `model-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.yml`);
  fs.writeFileSync(file, yaml, { mode: 0o600 });
  return file;
}

export function buildHeadlessArgs({ task, patches = [] }) {
  const args = ["--profile", "headless"];
  for (const patch of patches) {
    if (patch) {
      args.push("--patch", patch);
    }
  }
  args.push("--", task);
  return args;
}

function emitProgress(onProgress, message, phase = null, extra = {}) {
  if (!onProgress || !message) {
    return;
  }
  if (!phase && Object.keys(extra).length === 0) {
    onProgress(message);
    return;
  }
  onProgress({ message, phase, ...extra });
}

export function runHeadlessAgent(cwd, options = {}) {
  const envIn = options.env ?? process.env;
  const binary = options.binary ?? resolveDshBinary(envIn);
  const prompt = String(options.prompt ?? "").trim();
  if (!prompt) {
    return Promise.reject(new Error("A prompt is required for a DeepSeek Harness run."));
  }
  if (!options.unattendedOverlay) {
    return Promise.reject(new Error("Internal error: the unattended overlay path is required for every bridge run."));
  }

  const permissionMode = normalizePermissionMode(options.permissionMode) ?? "read-only";
  const args = buildHeadlessArgs({
    task: prompt,
    patches: [options.unattendedOverlay, options.modeOverlay, options.modelOverlay, ...(options.extraPatches ?? [])]
  });

  const env = {
    ...envIn,
    [PERMISSION_MODE_ENV]: permissionMode
  };
  delete env[TOOLS_MODE_ENV];
  delete env[BINARY_ENV];

  const platform = options.platform ?? process.platform;
  const detached = options.detached ?? platform !== "win32";

  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      detached,
      windowsHide: true
    });

    const agentPid = child.pid ?? null;
    emitProgress(options.onProgress, `Running dsh headless (${permissionMode}).`, "starting", {
      agentPid,
      pid: agentPid
    });

    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });

    const timeoutMs = Number(options.timeoutMs);
    let timer = null;
    if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
      timer = setTimeout(() => {
        terminateProcessTree(agentPid).catch(() => {});
      }, timeoutMs);
    }

    const clearTimer = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };

    child.on("error", (error) => {
      clearTimer();
      reject(error);
    });
    child.on("close", (code, signal) => {
      clearTimer();
      const status = code ?? (signal ? 1 : 0);
      emitProgress(
        options.onProgress,
        status === 0 ? "dsh finished." : `dsh exited with status ${status}.`,
        status === 0 ? "finalizing" : "failed",
        { agentPid }
      );
      resolve({
        status,
        signal,
        stdout,
        stderr,
        agentPid,
        finalMessage: stdout.trimEnd(),
        args,
        binary
      });
    });
  });
}

export function parseStructuredOutput(rawOutput, fallback = {}) {
  if (!rawOutput) {
    return {
      ...fallback,
      parsed: null,
      parseError: fallback.failureMessage ?? "dsh did not return a final structured message.",
      rawOutput: rawOutput ?? ""
    };
  }
  const text = String(rawOutput).trim();
  try {
    return { ...fallback, parsed: JSON.parse(text), parseError: null, rawOutput: text };
  } catch {
    // try fenced
  }
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    try {
      return { ...fallback, parsed: JSON.parse(fenced[1].trim()), parseError: null, rawOutput: text };
    } catch (error) {
      return { ...fallback, parsed: null, parseError: error.message, rawOutput: text };
    }
  }
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start !== -1 && end > start) {
    try {
      return { ...fallback, parsed: JSON.parse(text.slice(start, end + 1)), parseError: null, rawOutput: text };
    } catch (error) {
      return { ...fallback, parsed: null, parseError: error.message, rawOutput: text };
    }
  }
  return {
    ...fallback,
    parsed: null,
    parseError: "Could not parse structured JSON from dsh output.",
    rawOutput: text
  };
}

export function schemaInstructionsFromPath(schemaPath) {
  if (!schemaPath || !fs.existsSync(schemaPath)) {
    return "";
  }
  const schema = readJsonFile(schemaPath);
  return ["Return only valid JSON matching this schema:", "```json", JSON.stringify(schema, null, 2), "```"].join("\n");
}

export function buildReviewPrompt({ targetLabel, focusText, collectionGuidance, reviewInput }) {
  return [
    "You are performing a careful code review of the repository changes described below.",
    `Target: ${targetLabel}`,
    focusText ? `User focus: ${focusText}` : "User focus: none",
    "",
    "Rules:",
    "- Review only; do not modify files (your sandbox is read-only).",
    "- Prefer material findings over style nits.",
    "- Ground every finding in the provided context or read-only inspection.",
    collectionGuidance || "Use the repository context below as primary evidence.",
    "",
    reviewInput || "(no context)"
  ].join("\n");
}

export function probeProfile(profileName, { mustContain = null, cwd = process.cwd(), env = process.env, binary = null } = {}) {
  const bin = binary ?? resolveRunBinary(env).binary;
  if (!bin) {
    return { ready: false, detail: "no committed runtimeRef" };
  }
  const result = runCommand(bin, ["--profile", profileName, "--dump-config"], { cwd, env });
  if (result.status !== 0) {
    return {
      ready: false,
      detail: `dsh --profile ${profileName} --dump-config failed: ${(result.stderr || result.stdout).trim().slice(0, 300)}`
    };
  }
  if (mustContain && !result.stdout.includes(mustContain)) {
    return { ready: false, detail: `profile ${profileName} composes but is missing ${mustContain}` };
  }
  return { ready: true, detail: `profile ${profileName} composes${mustContain ? ` and includes ${mustContain}` : ""}` };
}

export function committedRuntimeRef(env = process.env) {
  return getCommittedRuntimeRef(env);
}
