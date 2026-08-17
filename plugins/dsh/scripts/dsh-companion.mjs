#!/usr/bin/env node
/**
 * Codex ↔ DeepSeek Harness companion. stdout is the user-facing result.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

import { parseArgs, splitRawArgumentString } from "./lib/args.mjs";
import { readStdinIfPiped } from "./lib/fs.mjs";
import { collectReviewContext, ensureGitRepository, resolveReviewTarget } from "./lib/git.mjs";
import {
  DEFAULT_CONTINUE_PROMPT,
  DEFAULT_MODEL,
  DEFAULT_REASONING_EFFORT,
  HARNESS_CLI_PACKAGE,
  HARNESS_NODE_FLOOR,
  HARNESS_NPM_VERSION,
  HARNESS_SDK_JSONRPC_PACKAGE,
  formatSupportedModes,
  getDshAuthStatus,
  getDshAvailability,
  inspectHarnessCheckout,
  installPinnedDshFromNpm,
  normalizeMode,
  normalizePermissionMode,
  normalizeReasoningEffort,
  parseStructuredOutput,
  pinnedSdkServerInstallSpecs,
  probeProfile,
  resolveDshBinary,
  resolveMode,
  resolveNpmCliBin,
  resolveSetupCandidateBinary,
  runHeadlessAgent,
  schemaInstructionsFromPath,
  selectHarnessNode,
  writeModeOverlay,
  writeModelOverlay,
  writeUnattendedOverlay,
  buildReviewPrompt
} from "./lib/dsh.mjs";
import {
  BROKER_STALE_SESSION_RPC_CODE,
  DEFAULT_BROKER_RUN_TIMEOUT_MS,
  brokerRequest,
  ensureBroker,
  getBrokerStatus,
  mintBrokerSessionId,
  stopBroker
} from "./lib/broker-client.mjs";
import {
  buildSingleJobSnapshot,
  buildStatusSnapshot,
  resolveCancelableJob,
  resolveJobKindLabel,
  resolveResultJob
} from "./lib/job-control.mjs";
import { binaryAvailable, describePid, terminateRecordedProcessTree } from "./lib/process.mjs";
import { interpolateTemplate, loadPromptTemplate } from "./lib/prompts.mjs";
import {
  claimJobTerminal,
  collectActiveWork,
  generateJobId,
  listJobs,
  markJobViewed,
  patchJobIfActive,
  purgeExpiredJobs,
  readStoredJob,
  resolveStateDir,
  upsertJob,
  writeJobFile
} from "./lib/state.mjs";
import {
  appendLogLine,
  createJobLogFile,
  createJobProgressUpdater,
  createJobRecord,
  createProgressReporter,
  resolveJobKillTargets,
  runTrackedJob,
  SESSION_ID_ENV
} from "./lib/tracked-jobs.mjs";
import {
  renderCancelReport,
  renderCheckReport,
  renderJobStatusReport,
  renderNativeReviewResult,
  renderReviewResult,
  renderStatusReport,
  renderStopRefusedReport,
  renderStoredJobResult,
  renderTaskResult
} from "./lib/render.mjs";
import { resolveWorkspaceRoot } from "./lib/workspace.mjs";
import { withSetupLock } from "./lib/setup-lock.mjs";
import {
  commitRuntimeConfig,
  computeProfileDigest,
  describeAmbientBinaryMismatch,
  getCommittedRuntimeRef,
  mintInstallId,
  mintProfileName,
  newInstallDir,
  readResolvedInstallIdentity,
  readRuntimeConfig,
  writeDispatcher
} from "./lib/runtime-config.mjs";
import { resolveDshHome, resolveStateRootHash } from "./lib/paths.mjs";

const ROOT_DIR = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const REVIEW_SCHEMA = path.join(ROOT_DIR, "schemas", "review-output.schema.json");
const JSONRPC_PLUGIN = HARNESS_SDK_JSONRPC_PACKAGE;
const MANAGED_MARKER = "# managed by dsh-plugin-codex";
const PLUGIN_VERSION = "0.1.0";

const MANAGED_PATCH = `${MANAGED_MARKER}
# stdout must stay JSON-RPC-only. Approval never; sandbox from DSH_PERMISSION_MODE.
- id: hmr
  disabled: true
- id: approval
  config:
    policy: never
- insert:
    - id: dsh-codex-sdk-jsonrpc
      name: '${JSONRPC_PLUGIN}'
`;

function printUsage() {
  console.log(
    [
      "Usage:",
      "  node scripts/dsh-companion.mjs check [--json] [--cwd <dir>]",
      "  node scripts/dsh-companion.mjs setup [--harness <checkout>] [--mode <m>] [--enable-review-gate] [--disable-review-gate] [--json]",
      "  node scripts/dsh-companion.mjs review   [--wait|--background] [--base <ref>] [--scope auto|working-tree|branch] [--model <m>] [--effort <e>] [--mode <m>]",
      "  node scripts/dsh-companion.mjs critique [--wait|--background] [--base <ref>] [--scope auto|working-tree|branch] [--model <m>] [--effort <e>] [--mode <m>] [focus]",
      "  node scripts/dsh-companion.mjs run [--background] [--write] [--session|--resume|--resume-last|--fresh] [--model <m>] [--effort <e>] [--mode <m>] [prompt]",
      "  node scripts/dsh-companion.mjs run-resume-candidate [--json]",
      "  node scripts/dsh-companion.mjs import --source <file> [--json]",
      "  node scripts/dsh-companion.mjs status [job-id] [--mine] [--wait] [--json]",
      "  node scripts/dsh-companion.mjs result [job-id] [--json]",
      "  node scripts/dsh-companion.mjs cancel [job-id] [--broker] [--purge] [--purge-runtime] [--json]",
      "  node scripts/dsh-companion.mjs run-worker --job-id <id>",
      "  node scripts/dsh-companion.mjs background-routing-context --kind review|critique|task [--json]"
    ].join("\n")
  );
}

function outputResult(value, asJson) {
  if (asJson) {
    console.log(JSON.stringify(value, null, 2));
  } else {
    process.stdout.write(value);
  }
}

function outputCommandResult(payload, rendered, asJson) {
  outputResult(asJson ? payload : rendered, asJson);
}

function normalizeArgv(argv) {
  if (argv.length === 1) {
    const [raw] = argv;
    if (!raw || !raw.trim()) {
      return [];
    }
    return splitRawArgumentString(raw);
  }
  return argv;
}

function parseCommandInput(argv, config = {}) {
  const parsed = parseArgs(normalizeArgv(argv), {
    ...config,
    aliasMap: { C: "cwd", m: "model", ...(config.aliasMap ?? {}) },
    unknownMode: config.unknownMode ?? "collect"
  });
  for (const token of parsed.unknown ?? []) {
    process.stderr.write(`Warning: ignoring unknown option ${token}\n`);
  }
  return parsed;
}

function resolveCommandCwd(options = {}) {
  return options.cwd ? path.resolve(process.cwd(), options.cwd) : process.cwd();
}

function firstMeaningfulLine(text, fallback) {
  const line = String(text ?? "")
    .split(/\r?\n/)
    .map((value) => value.trim())
    .find(Boolean);
  return line ?? fallback;
}

function describePluginBuild() {
  return { ok: true, detail: `dsh-plugin-codex ${PLUGIN_VERSION}` };
}

function requireHarnessNode() {
  const harnessNode = selectHarnessNode();
  if (!harnessNode) {
    throw new Error(
      `Running DeepSeek Harness needs Node >= ${HARNESS_NODE_FLOOR} (or >= 24); this environment has ${process.version}.`
    );
  }
  return harnessNode;
}

function profileDir(profileName, env = process.env) {
  return path.join(resolveDshHome(env), "profiles", profileName);
}

async function buildCheckReport(cwd, actionsTaken = []) {
  const nodeStatus = binaryAvailable("node", ["--version"], { cwd });
  const committed = getCommittedRuntimeRef();
  const binary = committed?.executablePath ?? null;
  const dshStatus = binary
    ? { ...getDshAvailability(cwd, { binary }), source: "runtimeRef" }
    : { available: false, detail: "no committed runtimeRef (run $dsh:setup)", source: null, binary: null };
  const authStatus = dshStatus.available ? getDshAuthStatus(cwd) : { ok: false, detail: "dsh unavailable; skipped" };
  const profileName = committed?.profileName ?? null;
  let profileStatus = dshStatus.available && profileName
    ? probeProfile(profileName, { mustContain: JSONRPC_PLUGIN, cwd, binary })
    : { ready: false, detail: profileName ? "dsh unavailable; skipped" : "no committed profileName" };
  const brokerStatus = await getBrokerStatus(resolveWorkspaceRoot(cwd));
  const pluginConfig = readRuntimeConfig();
  const harnessNode = selectHarnessNode();
  const ambient = describeAmbientBinaryMismatch();

  let mode;
  try {
    const envRaw = String(process.env.DSH_CODEX_MODE ?? "").trim();
    if (envRaw) {
      const value = normalizeMode(envRaw);
      mode = { ok: true, value, source: "DSH_CODEX_MODE", detail: `${value} (DSH_CODEX_MODE; per-run --mode overrides)` };
    } else if (pluginConfig.defaultMode) {
      const value = normalizeMode(pluginConfig.defaultMode);
      mode = {
        ok: true,
        value,
        source: "plugin config",
        detail: `${value} (plugin config; per-run --mode overrides)`
      };
    } else {
      const value = resolveMode({ config: pluginConfig, env: {} });
      mode = { ok: true, value, source: "built-in default", detail: `${value} (built-in default; per-run --mode overrides)` };
    }
  } catch (error) {
    const source = String(process.env.DSH_CODEX_MODE ?? "").trim() ? "DSH_CODEX_MODE" : "plugin config";
    mode = { ok: false, value: null, source, detail: error.message };
  }

  const nextSteps = [];
  if (!dshStatus.available) {
    nextSteps.push(
      `Run $dsh:setup — installs ${HARNESS_CLI_PACKAGE}@${HARNESS_NPM_VERSION} and a versioned multi-turn profile.`
    );
  }
  if (ambient) {
    nextSteps.push(ambient.detail);
  }
  if (!harnessNode) {
    nextSteps.push(`Running the harness needs Node >= ${HARNESS_NODE_FLOOR}; this environment has ${process.version}.`);
  }
  if (dshStatus.available && !authStatus.ok) {
    nextSteps.push("Provide DEEPSEEK_API_KEY (env, $DSH_HOME/.credentials.yaml, or .env).");
  }
  if (dshStatus.available && !profileStatus.ready) {
    nextSteps.push("Run $dsh:setup to create the committed multi-turn profile.");
  }
  if (!mode.ok) {
    nextSteps.push(`DSH_CODEX_MODE is unsupported (${mode.detail}). Unset it or set it to ${formatSupportedModes()}.`);
  }

  let harness = null;
  if (committed?.source === "harness" && committed.harnessRoot) {
    const inspection = inspectHarnessCheckout(committed.harnessRoot);
    const stale =
      (committed.harnessCommit && inspection.commit && committed.harnessCommit !== inspection.commit) ||
      (committed.harnessLibDigest && inspection.libDigest && committed.harnessLibDigest !== inspection.libDigest);
    harness = {
      ok: inspection.valid && inspection.built && !stale,
      detail: stale
        ? `checkout ${committed.harnessRoot} changed since setup (HEAD ${inspection.commit ?? "unknown"}); run $dsh:setup --harness again`
        : `${committed.harnessRoot} @ ${inspection.commit ?? "unknown"}`
    };
    if (stale) {
      nextSteps.push(harness.detail);
    }
  }

  return {
    ready: nodeStatus.available && dshStatus.available && authStatus.ok && Boolean(committed) && mode.ok && Boolean(harnessNode),
    multiTurnReady: profileStatus.ready && mode.ok && Boolean(committed),
    plugin: describePluginBuild(),
    node: nodeStatus,
    dsh: dshStatus,
    runtimeRef: committed
      ? { ok: true, detail: `${committed.executablePath} · ${committed.profileName}` }
      : { ok: false, detail: "missing" },
    ambientBinary: ambient,
    auth: authStatus,
    profile: profileStatus,
    mode,
    npm:
      committed?.source === "npm"
        ? { ok: true, detail: `${HARNESS_CLI_PACKAGE}@${HARNESS_NPM_VERSION}` }
        : null,
    harness,
    reviewGate: {
      ok: true,
      detail: pluginConfig.reviewGate ? "enabled (Stop hook)" : "disabled"
    },
    hooks: {
      ok: true,
      detail: "optional; trust via /hooks if you enable unread reminders or the review gate"
    },
    broker: {
      detail: brokerStatus
        ? `running (pid ${brokerStatus.pid}, model ${brokerStatus.model}, mode ${brokerStatus.mode ?? "standard"}${brokerStatus.poisoned ? ", POISONED" : ""})`
        : "not running (starts on demand)"
    },
    actionsTaken,
    nextSteps
  };
}

async function handleCheck(argv) {
  const { options } = parseCommandInput(argv, { valueOptions: ["cwd"], booleanOptions: ["json"] });
  const cwd = resolveCommandCwd(options);
  const report = await buildCheckReport(cwd);
  outputCommandResult(report, renderCheckReport(report), options.json);
}

function allocateExclusiveProfileDir(profileDigest, ownerToken) {
  for (let attempt = 0; attempt < 16; attempt += 1) {
    const profileName = mintProfileName({ profileDigest });
    const dest = profileDir(profileName);
    if (!fs.existsSync(dest)) {
      fs.mkdirSync(dest, { recursive: true, mode: 0o700 });
      fs.writeFileSync(path.join(dest, ".dsh-codex-owner"), `${ownerToken}\n`, { mode: 0o600 });
      return { profileName, dest };
    }
    if (fs.readdirSync(dest).length === 0) {
      fs.writeFileSync(path.join(dest, ".dsh-codex-owner"), `${ownerToken}\n`, { mode: 0o600 });
      return { profileName, dest };
    }
  }
  throw new Error("Could not allocate an exclusive versioned profile directory; retry $dsh:setup.");
}

function cleanupUncommittedCandidate(dest, installDir, previousRef) {
  if (dest && fs.existsSync(dest)) {
    const committed = previousRef?.profileName;
    const name = path.basename(dest);
    if (name !== committed) {
      fs.rmSync(dest, { recursive: true, force: true });
    }
  }
  if (installDir && fs.existsSync(installDir)) {
    const committedInstall = previousRef?.installId;
    if (path.basename(installDir) !== committedInstall) {
      fs.rmSync(installDir, { recursive: true, force: true });
    }
  }
}

async function handleSetup(argv) {
  const { options } = parseCommandInput(argv, {
    valueOptions: ["cwd", "harness", "mode"],
    booleanOptions: ["json", "enable-review-gate", "disable-review-gate"]
  });
  const cwd = resolveCommandCwd(options);
  const actionsTaken = [];

  await withSetupLock(async (lock) => {
    writeDispatcher();
    const previous = readRuntimeConfig();
    const defaultMode = options.mode ? normalizeMode(options.mode) : previous.defaultMode ?? null;
    if (options.mode) {
      actionsTaken.push(`Will persist default agent mode ${defaultMode} in the same config commit.`);
    }
    let reviewGate = previous.reviewGate === true;
    if (options["enable-review-gate"]) {
      reviewGate = true;
      actionsTaken.push("Will enable the optional Stop review gate (trust hooks via /hooks).");
    } else if (options["disable-review-gate"]) {
      reviewGate = false;
      actionsTaken.push("Will disable the Stop review gate.");
    }

    requireHarnessNode();
    let executablePath = null;
    let installId = null;
    let source = null;
    let executableIdentity = "";
    let installDir = null;
    let harnessMeta = {};

    if (options.harness) {
      const inspection = inspectHarnessCheckout(path.resolve(cwd, options.harness));
      if (!inspection.valid || !inspection.installed || !inspection.built) {
        throw new Error(`--harness rejected: ${inspection.reason ?? "checkout not installed/built"}`);
      }
      executablePath = inspection.binPath;
      installId = `harness-${inspection.commit ?? "unknown"}`;
      source = "harness";
      executableIdentity = `harness:${inspection.root}@${inspection.commit ?? "unknown"}:${inspection.libDigest ?? ""}`;
      harnessMeta = {
        harnessRoot: inspection.root,
        harnessCommit: inspection.commit,
        harnessLibDigest: inspection.libDigest
      };
      actionsTaken.push(`Using harness checkout ${inspection.root} @ ${inspection.commit ?? "unknown"} (dev mode).`);
    } else {
      const candidate = resolveSetupCandidateBinary();
      if (candidate.source === "env" && fs.existsSync(candidate.binary)) {
        executablePath = path.resolve(candidate.binary);
        installId = `env-${createHash("sha256").update(executablePath).digest("hex").slice(0, 8)}`;
        source = "env";
        executableIdentity = `env:${executablePath}`;
        actionsTaken.push(`Captured DSH_BINARY=${executablePath} into runtimeRef (runtime will not reread the env).`);
      } else if (getCommittedRuntimeRef()?.executablePath && fs.existsSync(getCommittedRuntimeRef().executablePath)) {
        const ref = getCommittedRuntimeRef();
        executablePath = ref.executablePath;
        installId = ref.installId;
        source = ref.source;
        executableIdentity = `${ref.source}:${ref.executablePath}`;
        harnessMeta = {
          harnessRoot: ref.harnessRoot ?? null,
          harnessCommit: ref.harnessCommit ?? null,
          harnessLibDigest: ref.harnessLibDigest ?? null
        };
      } else {
        installId = mintInstallId(HARNESS_NPM_VERSION);
        installDir = newInstallDir(installId);
        const binJs = installPinnedDshFromNpm(installDir, { actionsTaken });
        const node = requireHarnessNode();
        const wrapper = path.join(installDir, "dsh");
        fs.writeFileSync(wrapper, `#!/bin/sh\nexec "${node.command}" "${binJs}" "$@"\n`, { mode: 0o755 });
        executablePath = wrapper;
        source = "npm";
        executableIdentity = `npm:${HARNESS_NPM_VERSION}:${binJs}`;
      }
    }

    const sdkSpecs = options.harness
      ? [path.join(path.resolve(cwd, options.harness), "packages", "sdk", "server")]
      : pinnedSdkServerInstallSpecs();
    const resolvedIdentity = installDir ? readResolvedInstallIdentity(installDir) : "";
    const profileDigest = computeProfileDigest({
      sdkSpecs,
      patchText: MANAGED_PATCH,
      executableIdentity,
      resolvedIdentity
    });
    let dest = null;
    let profileName = null;
    try {
      const allocated = allocateExclusiveProfileDir(profileDigest, lock.token);
      dest = allocated.dest;
      profileName = allocated.profileName;

      const pnpmStatus = binaryAvailable("pnpm", ["--version"], { cwd });
      if (!pnpmStatus.available) {
        throw new Error("Profile setup needs pnpm on PATH (`corepack enable`).");
      }
      const add = (await import("./lib/process.mjs")).runCommand(
        executablePath,
        ["plugin", "--profile", profileName, "add", ...sdkSpecs],
        { cwd }
      );
      if (add.status !== 0) {
        throw new Error(`dsh plugin add failed:\n${(add.stderr || add.stdout).trim().slice(0, 800)}`);
      }

      const patchFile = path.join(dest, "cordis.patch.yml");
      const existing = fs.existsSync(patchFile) ? fs.readFileSync(patchFile, "utf8") : "";
      const base = existing.replace(/^\[\][ \t]*$/m, "").trimEnd();
      const next = base.trim() ? `${base}\n\n${MANAGED_PATCH}` : MANAGED_PATCH;
      fs.writeFileSync(patchFile, next, { mode: 0o600 });

      const probe = probeProfile(profileName, { mustContain: JSONRPC_PLUGIN, cwd, binary: executablePath });
      if (!probe.ready) {
        throw new Error(`Profile still not ready after setup: ${probe.detail}`);
      }

      commitRuntimeConfig({
        ...previous,
        defaultMode,
        reviewGate,
        runtimeRef: {
          executablePath,
          installId,
          profileName,
          sdkProfileVersion: source === "harness" ? `harness:${executableIdentity}` : `npm:${HARNESS_NPM_VERSION}`,
          profileDigest,
          source,
          ...harnessMeta
        }
      });
      actionsTaken.push(`Committed runtimeRef → ${executablePath} / ${profileName}.`);
    } catch (error) {
      cleanupUncommittedCandidate(dest, installDir, previous.runtimeRef);
      throw error;
    }
  });

  const report = await buildCheckReport(cwd, actionsTaken);
  outputCommandResult(report, renderCheckReport(report), options.json);
}

function spawnDetachedWorker(jobId, cwd, workspaceRoot) {
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "run-worker", "--job-id", jobId, "--cwd", cwd], {
    cwd,
    env: process.env,
    detached: true,
    stdio: "ignore",
    windowsHide: true
  });
  child.on("error", (error) => {
    claimJobTerminal(workspaceRoot, jobId, "failed", {
      errorMessage: `Failed to start background worker: ${error.message}`,
      phase: "failed"
    });
  });
  child.unref();
  const identity = describePid(child.pid);
  return identity;
}

function enqueueBackgroundJob({ job, request, workspaceRoot, cwd }) {
  job.status = "queued";
  job.phase = "queued";
  job.bridgePid = null;
  job.bridgeStartTime = null;
  job.pid = null;
  job.pidStartTime = null;
  job.request = request;
  writeJobFile(workspaceRoot, job.id, job);
  upsertJob(workspaceRoot, job);
  const worker = spawnDetachedWorker(job.id, cwd, workspaceRoot);
  if (worker.pid) {
    patchJobIfActive(workspaceRoot, job.id, {
      pid: worker.pid,
      bridgePid: worker.pid,
      pidStartTime: worker.startTime,
      bridgeStartTime: worker.startTime
    });
  }
  return worker;
}

async function executeReviewRun(request) {
  const binary = resolveDshBinary();
  if (!getCommittedRuntimeRef()) {
    throw new Error("No committed runtimeRef. Run $dsh:setup.");
  }
  ensureGitRepository(request.cwd);
  const target = resolveReviewTarget(request.cwd, { base: request.base, scope: request.scope });
  const focusText = request.focusText?.trim() ?? "";
  const reviewName = request.reviewName ?? "Review";
  const context = collectReviewContext(request.cwd, target);
  if (context.empty) {
    throw new Error(`Nothing to review: ${target.label} has no changes.`);
  }

  let prompt;
  let structured = false;
  if (reviewName === "Critique") {
    const template = loadPromptTemplate(ROOT_DIR, "critique");
    prompt = interpolateTemplate(template, {
      REVIEW_KIND: "Critique",
      TARGET_LABEL: context.target.label,
      USER_FOCUS: focusText || "No extra focus provided.",
      REVIEW_COLLECTION_GUIDANCE: context.collectionGuidance,
      REVIEW_INPUT: context.content
    });
    const schemaHint = schemaInstructionsFromPath(REVIEW_SCHEMA);
    if (schemaHint) {
      prompt = `${prompt}\n\n${schemaHint}`;
    }
    structured = true;
  } else {
    prompt = buildReviewPrompt({
      targetLabel: context.target.label,
      focusText,
      collectionGuidance: context.collectionGuidance,
      reviewInput: context.content
    });
  }

  const stateDir = resolveStateDir(request.cwd);
  const mode = normalizeMode(request.mode) ?? resolveMode({ config: readRuntimeConfig() });
  const result = await runHeadlessAgent(context.repoRoot, {
    binary,
    prompt,
    permissionMode: "read-only",
    unattendedOverlay: writeUnattendedOverlay(stateDir, "read-only"),
    modeOverlay: writeModeOverlay(stateDir, mode),
    modelOverlay: writeModelOverlay(stateDir, {
      model: request.model ?? DEFAULT_MODEL,
      effort: request.effort ?? DEFAULT_REASONING_EFFORT
    }),
    timeoutMs: request.timeoutMs ?? DEFAULT_BROKER_RUN_TIMEOUT_MS,
    onProgress: request.onProgress
  });

  if (structured) {
    const parsed = parseStructuredOutput(result.finalMessage, {
      status: result.status,
      failureMessage: result.stderr
    });
    const payload = {
      review: reviewName,
      target,
      agentMode: mode,
      context: { repoRoot: context.repoRoot, branch: context.branch, summary: context.summary },
      dsh: { status: result.status, stderr: result.stderr, stdout: result.finalMessage },
      result: parsed.parsed,
      rawOutput: parsed.rawOutput,
      parseError: parsed.parseError
    };
    return {
      exitStatus: result.status,
      payload,
      rendered: renderReviewResult(parsed, { reviewLabel: reviewName, targetLabel: target.label }),
      summary: firstMeaningfulLine(result.finalMessage, `${reviewName} finished`)
    };
  }

  return {
    exitStatus: result.status,
    payload: { review: reviewName, target, agentMode: mode, stdout: result.finalMessage, status: result.status },
    rendered: renderNativeReviewResult(
      { status: result.status, stdout: result.finalMessage, stderr: result.stderr },
      { reviewLabel: reviewName, targetLabel: target.label }
    ),
    summary: firstMeaningfulLine(result.finalMessage, `${reviewName} finished`)
  };
}

async function handleReviewLike(kind, argv) {
  const { options, positionals } = parseCommandInput(argv, {
    valueOptions: ["cwd", "base", "scope", "model", "effort", "mode", "job-id", "owner-session-id", "timeout-ms"],
    booleanOptions: ["json", "wait", "background"],
    unknownMode: "positional"
  });
  const cwd = resolveCommandCwd(options);
  const workspaceRoot = resolveWorkspaceRoot(cwd);
  const background = Boolean(options.background) && !options.wait;
  const request = {
    cwd: workspaceRoot,
    base: options.base ?? null,
    scope: options.scope ?? "auto",
    model: options.model ?? null,
    effort: options.effort ?? null,
    mode: options.mode ?? null,
    timeoutMs: options["timeout-ms"] ? Number(options["timeout-ms"]) : null,
    focusText: positionals.join(" "),
    reviewName: kind === "critique" ? "Critique" : "Review"
  };
  if (request.timeoutMs != null && (!Number.isInteger(request.timeoutMs) || request.timeoutMs <= 0)) {
    throw new Error("--timeout-ms must be a positive integer.");
  }

  if (background) {
    const jobId = options["job-id"] || generateJobId(kind);
    const job = createJobRecord({
      id: jobId,
      kind,
      kindLabel: resolveJobKindLabel(kind),
      title: `${request.reviewName} ${workspaceRoot}`,
      workspaceRoot,
      jobClass: kind,
      summary: request.focusText || request.reviewName,
      write: false,
      agentMode: request.mode ?? resolveMode({ config: readRuntimeConfig() }),
      ownerSessionId: options["owner-session-id"] ?? process.env[SESSION_ID_ENV] ?? null
    });
    enqueueBackgroundJob({
      job,
      request: { type: kind, ...request },
      workspaceRoot,
      cwd: workspaceRoot
    });
    const payload = { id: jobId, status: "queued", hint: `$dsh:status ${jobId} · $dsh:result ${jobId}` };
    outputCommandResult(payload, `Started ${kind} in the background as ${jobId}.\nCheck with $dsh:status ${jobId}.\n`, options.json);
    return;
  }

  const jobId = generateJobId(kind);
  const logFile = createJobLogFile(workspaceRoot, jobId, request.reviewName);
  const job = createJobRecord({
    id: jobId,
    kind,
    kindLabel: resolveJobKindLabel(kind),
    title: `${request.reviewName}`,
    workspaceRoot,
    jobClass: kind,
    summary: request.focusText || request.reviewName,
    write: false,
    agentMode: request.mode ?? resolveMode({ config: readRuntimeConfig() }),
    ownerSessionId: options["owner-session-id"] ?? process.env[SESSION_ID_ENV] ?? null
  });
  const onProgress = createProgressReporter({
    stderr: true,
    logFile,
    onEvent: createJobProgressUpdater(workspaceRoot, jobId)
  });
  const execution = await runTrackedJob(job, () => executeReviewRun({ ...request, onProgress }), { logFile });
  outputCommandResult(execution.payload, execution.rendered, options.json);
  process.exitCode = execution.exitStatus === 0 ? 0 : 1;
}

async function executeTaskRun(request) {
  const binary = resolveDshBinary();
  const ref = getCommittedRuntimeRef();
  if (!ref) {
    throw new Error("No committed runtimeRef. Run $dsh:setup.");
  }
  const prompt = String(request.prompt ?? "").trim() || DEFAULT_CONTINUE_PROMPT;
  const write = Boolean(request.write);
  const mode = request.resume
    ? null
    : normalizeMode(request.mode) ?? resolveMode({ config: readRuntimeConfig() });
  const permissionMode = write ? "workspace-write" : "read-only";

  if ((request.session || request.resume) && !request.fresh) {
    const workspaceRoot = resolveWorkspaceRoot(request.cwd);
    if (request.resume) {
      const jobs = listJobs(workspaceRoot).filter((job) => job.dshSessionId && job.dshSessionGeneration);
      const latest = jobs.sort((a, b) => String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")))[0];
      if (!latest) {
        throw new Error("No resumable dsh session recorded. Use --fresh or omit --resume.");
      }
      const status = await getBrokerStatus(workspaceRoot);
      if (!status) {
        throw new Error("No live broker holds the recorded session. Start a fresh --session run.");
      }
      if (status.generation !== latest.dshSessionGeneration) {
        throw new Error("The broker runtime restarted; the recorded session is gone.");
      }
      request.dshSessionId = latest.dshSessionId;
      request.expectedGeneration = latest.dshSessionGeneration;
    }
    const requestedModel = request.model ?? DEFAULT_MODEL;
    const requestedEffort = request.effort ?? DEFAULT_REASONING_EFFORT;
    const requestedMode = mode ?? resolveMode({ config: readRuntimeConfig() });
    const socketPath = await ensureBroker(workspaceRoot, {
      permissionMode,
      model: requestedModel,
      effort: requestedEffort,
      mode: requestedMode
    });
    const live = await getBrokerStatus(workspaceRoot);
    const sessionId = request.dshSessionId || mintBrokerSessionId();
    const result = await brokerRequest(
      socketPath,
      "run",
      {
        sessionId,
        prompt,
        timeoutMs: request.timeoutMs ?? DEFAULT_BROKER_RUN_TIMEOUT_MS,
        expectedGeneration: request.expectedGeneration
      },
      { timeoutMs: (request.timeoutMs ?? DEFAULT_BROKER_RUN_TIMEOUT_MS) + 30_000 }
    );
    const liveWrite = (live?.permissionMode ?? permissionMode) === "workspace-write";
    return {
      exitStatus: 0,
      payload: { sessionId: result.sessionId, generation: result.generation, text: result.finalResponse },
      rendered: renderTaskResult(
        { rawOutput: result.finalResponse },
        {
          title: "Task",
          jobId: request.jobId,
          write: liveWrite,
          agentMode: live?.mode ?? requestedMode,
          dshSessionId: result.sessionId
        }
      ),
      summary: firstMeaningfulLine(result.finalResponse, "Task finished"),
      dshSessionId: result.sessionId,
      dshSessionGeneration: result.generation
    };
  }

  const stateDir = resolveStateDir(request.cwd);
  const resolvedMode = mode ?? resolveMode({ config: readRuntimeConfig() });
  const result = await runHeadlessAgent(request.cwd, {
    binary,
    prompt,
    permissionMode,
    unattendedOverlay: writeUnattendedOverlay(stateDir, permissionMode),
    modeOverlay: writeModeOverlay(stateDir, resolvedMode),
    modelOverlay: writeModelOverlay(stateDir, {
      model: request.model ?? DEFAULT_MODEL,
      effort: request.effort ?? DEFAULT_REASONING_EFFORT
    }),
    timeoutMs: request.timeoutMs ?? DEFAULT_BROKER_RUN_TIMEOUT_MS,
    onProgress: request.onProgress
  });
  return {
    exitStatus: result.status,
    payload: { stdout: result.finalMessage, status: result.status, agentMode: resolvedMode },
    rendered: renderTaskResult(
      { rawOutput: result.finalMessage, failureMessage: result.status === 0 ? null : result.stderr },
      { title: "Task", jobId: request.jobId, write, agentMode: resolvedMode }
    ),
    summary: firstMeaningfulLine(result.finalMessage, "Task finished")
  };
}

async function handleRun(argv, { forceWrite = false } = {}) {
  const { options, positionals } = parseCommandInput(argv, {
    valueOptions: ["cwd", "model", "effort", "mode", "prompt-file", "timeout-ms", "job-id", "owner-session-id"],
    booleanOptions: ["json", "background", "write", "session", "resume", "resume-last", "fresh", "wait"],
    unknownMode: "positional"
  });
  const cwd = resolveCommandCwd(options);
  const workspaceRoot = resolveWorkspaceRoot(cwd);
  let prompt = positionals.join(" ").trim();
  if (options["prompt-file"]) {
    prompt = fs.readFileSync(path.resolve(cwd, options["prompt-file"]), "utf8");
  }
  if (!prompt) {
    prompt = readStdinIfPiped();
  }
  const fresh = Boolean(options.fresh);
  const request = {
    cwd: workspaceRoot,
    prompt,
    write: forceWrite || Boolean(options.write),
    session: Boolean(options.session) && !fresh,
    resume: Boolean(options.resume || options["resume-last"]) && !fresh,
    fresh,
    model: options.model ?? null,
    effort: options.effort ?? null,
    mode: options.mode ?? null,
    timeoutMs: options["timeout-ms"] ? Number(options["timeout-ms"]) : null
  };
  if (request.timeoutMs != null && (!Number.isInteger(request.timeoutMs) || request.timeoutMs <= 0)) {
    throw new Error("--timeout-ms must be a positive integer.");
  }
  if (request.resume && request.mode) {
    process.stderr.write("Warning: --mode is ignored on --resume; the broker keeps its startup mode.\n");
  }
  if (fresh && (options.session || options.resume || options["resume-last"])) {
    process.stderr.write("Warning: --fresh forces a one-shot run; --session/--resume are ignored.\n");
  }

  const background = Boolean(options.background) && !options.wait;
  if (background) {
    const jobId = options["job-id"] || generateJobId("task");
    const job = createJobRecord({
      id: jobId,
      kind: "task",
      kindLabel: "Rescue",
      title: firstMeaningfulLine(prompt, "Task"),
      workspaceRoot,
      jobClass: "task",
      summary: firstMeaningfulLine(prompt, "Task"),
      write: request.write,
      broker: request.session || request.resume,
      agentMode: request.mode ?? resolveMode({ config: readRuntimeConfig() }),
      ownerSessionId: options["owner-session-id"] ?? process.env[SESSION_ID_ENV] ?? null
    });
    enqueueBackgroundJob({
      job,
      request: { type: "task", ...request },
      workspaceRoot,
      cwd: workspaceRoot
    });
    const payload = { id: jobId, status: "queued" };
    outputCommandResult(payload, `Started task in the background as ${jobId}.\n`, options.json);
    return;
  }

  const jobId = generateJobId("task");
  const logFile = createJobLogFile(workspaceRoot, jobId, "Task");
  const job = createJobRecord({
    id: jobId,
    kind: "task",
    kindLabel: "Rescue",
    title: firstMeaningfulLine(prompt, "Task"),
    workspaceRoot,
    jobClass: "task",
    summary: firstMeaningfulLine(prompt, "Task"),
    write: request.write,
    broker: request.session || request.resume,
    agentMode: request.mode ?? resolveMode({ config: readRuntimeConfig() }),
    ownerSessionId: options["owner-session-id"] ?? process.env[SESSION_ID_ENV] ?? null
  });
  const onProgress = createProgressReporter({
    stderr: true,
    logFile,
    onEvent: createJobProgressUpdater(workspaceRoot, jobId)
  });
  const execution = await runTrackedJob(job, () => executeTaskRun({ ...request, jobId, onProgress }), { logFile });
  outputCommandResult(execution.payload, execution.rendered, options.json);
  process.exitCode = execution.exitStatus === 0 ? 0 : 1;
}

async function handleRunWorker(argv) {
  const { options } = parseCommandInput(argv, { valueOptions: ["cwd", "job-id"] });
  const cwd = resolveCommandCwd(options);
  const workspaceRoot = resolveWorkspaceRoot(cwd);
  const jobId = options["job-id"];
  if (!jobId) {
    throw new Error("run-worker requires --job-id");
  }
  const stored = readStoredJob(workspaceRoot, jobId);
  if (!stored?.request) {
    throw new Error(`Job ${jobId} has no queued request.`);
  }
  if (stored.status === "cancelled" || stored.status === "completed" || stored.status === "failed") {
    return;
  }
  const logFile = stored.logFile || createJobLogFile(workspaceRoot, jobId, stored.title ?? jobId);
  const onProgress = createProgressReporter({
    stderr: false,
    logFile,
    onEvent: createJobProgressUpdater(workspaceRoot, jobId)
  });
  const req = stored.request;
  if (req.type === "review" || req.type === "critique") {
    await runTrackedJob(stored, () => executeReviewRun({ ...req, onProgress }), { logFile });
    return;
  }
  await runTrackedJob(stored, () => executeTaskRun({ ...req, jobId, onProgress }), { logFile });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function jobsStillActive(jobs) {
  return jobs.some((job) => job.status === "queued" || job.status === "running");
}

async function handleStatus(argv) {
  const { options, positionals } = parseCommandInput(argv, {
    valueOptions: ["cwd"],
    booleanOptions: ["json", "mine", "wait", "all"]
  });
  const cwd = resolveCommandCwd(options);
  const deadline = Date.now() + 30 * 60 * 1000;
  while (true) {
    if (positionals[0]) {
      const snap = buildSingleJobSnapshot(cwd, positionals[0]);
      if (!options.wait || !jobsStillActive([snap.job]) || Date.now() >= deadline) {
        outputCommandResult(snap, renderJobStatusReport(snap.job), options.json);
        return;
      }
    } else {
      const snap = buildStatusSnapshot(cwd, {
        mine: Boolean(options.mine),
        ownerSessionId: process.env[SESSION_ID_ENV] || null
      });
      if (!options.wait || !jobsStillActive(snap.jobs) || Date.now() >= deadline) {
        outputCommandResult(snap, renderStatusReport(snap), options.json);
        return;
      }
    }
    await sleep(500);
  }
}

async function handleResult(argv) {
  const { options, positionals } = parseCommandInput(argv, { valueOptions: ["cwd"], booleanOptions: ["json"] });
  const cwd = resolveCommandCwd(options);
  const snap = resolveResultJob(cwd, positionals[0] ?? null);
  markJobViewed(snap.workspaceRoot, snap.job.id);
  outputCommandResult(snap, renderStoredJobResult(snap.job, snap.stored), options.json);
}

async function handleCancel(argv) {
  const { options, positionals } = parseCommandInput(argv, {
    valueOptions: ["cwd"],
    booleanOptions: ["json", "broker", "purge", "purge-runtime"]
  });
  const cwd = resolveCommandCwd(options);
  const workspaceRoot = resolveWorkspaceRoot(cwd);

  if (options["purge-runtime"]) {
    await withSetupLock(() => {
      const work = collectActiveWork();
      if (work.active) {
        throw new Error(
          `Cannot purge-runtime while this state root has ${work.jobs.length} active job(s) and ${work.brokers.length} live broker(s).`
        );
      }
      const prefix = `dsh-codex-${resolveStateRootHash()}-`;
      const profiles = path.join(resolveDshHome(), "profiles");
      const removed = [];
      if (fs.existsSync(profiles)) {
        for (const name of fs.readdirSync(profiles)) {
          if (!name.startsWith(prefix)) {
            continue;
          }
          fs.rmSync(path.join(profiles, name), { recursive: true, force: true });
          removed.push(name);
        }
      }
      const previous = readRuntimeConfig();
      commitRuntimeConfig({ ...previous, runtimeRef: null });
      outputCommandResult(
        { removed, runtimeRefCleared: true },
        `Purged ${removed.length} profile(s) in this state-root namespace and cleared runtimeRef.\n`,
        options.json
      );
    });
    return;
  }

  if (options.purge) {
    const removed = purgeExpiredJobs(workspaceRoot);
    outputCommandResult({ removed }, `Purged ${removed.length} expired job(s).\n`, options.json);
    return;
  }

  if (options.broker && !positionals[0]) {
    const stopped = await stopBroker(workspaceRoot);
    outputCommandResult({ stopped }, stopped ? "Stopped the DSH broker.\n" : "No live broker to stop.\n", options.json);
    return;
  }

  const { job } = resolveCancelableJob(cwd, positionals[0] ?? null);
  if (job.status === "stale") {
    claimJobTerminal(workspaceRoot, job.id, "cancelled", { errorMessage: "Cancelled stale job.", phase: "cancelled" });
    outputCommandResult({ id: job.id, stale: true }, renderCancelReport(job, { stale: true }), options.json);
    return;
  }
  const claimed = claimJobTerminal(workspaceRoot, job.id, "cancelled", {
    errorMessage: "Cancelled by user.",
    phase: "cancelled"
  });
  if (!claimed) {
    outputCommandResult({ id: job.id, refused: true }, renderStopRefusedReport(job), options.json);
    return;
  }
  let brokerStopped = false;
  if (job.broker) {
    brokerStopped = await stopBroker(workspaceRoot);
  }
  for (const target of resolveJobKillTargets(job)) {
    await terminateRecordedProcessTree(target.pid, target.startTime);
  }
  outputCommandResult({ id: job.id, brokerStopped }, renderCancelReport(job, { brokerStopped }), options.json);
}

async function handleResumeCandidate(argv) {
  const { options } = parseCommandInput(argv, { valueOptions: ["cwd"], booleanOptions: ["json"] });
  const cwd = resolveCommandCwd(options);
  const workspaceRoot = resolveWorkspaceRoot(cwd);
  const jobs = listJobs(workspaceRoot).filter((job) => job.dshSessionId && job.dshSessionGeneration);
  const latest = jobs.sort((a, b) => String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")))[0];
  const status = await getBrokerStatus(workspaceRoot);
  const available = Boolean(
    latest && status && status.generation === latest.dshSessionGeneration && !status.poisoned
  );
  outputCommandResult(
    { available, jobId: latest?.id ?? null, dshSessionId: latest?.dshSessionId ?? null },
    available ? `Resumable session ${latest.dshSessionId} is available.\n` : "No resumable session.\n",
    options.json
  );
}

async function handleImport(argv) {
  const { options } = parseCommandInput(argv, {
    valueOptions: ["cwd", "source"],
    booleanOptions: ["json", "write"]
  });
  if (!options.source) {
    throw new Error("import requires --source <file>. Automatic transcript selection is not supported.");
  }
  const source = path.resolve(resolveCommandCwd(options), options.source);
  if (!fs.existsSync(source) || !fs.statSync(source).isFile()) {
    throw new Error(`import source not found: ${source}`);
  }
  const raw = fs.readFileSync(source, "utf8");
  if (!raw.trim()) {
    throw new Error(`import source is empty: ${source}`);
  }
  const digest = raw.slice(0, 24_000);
  const cwd = resolveWorkspaceRoot(resolveCommandCwd(options));
  const template = loadPromptTemplate(ROOT_DIR, "import");
  const prompt = interpolateTemplate(template, {
    WORKSPACE_ROOT: cwd,
    TRANSCRIPT_DIGEST: digest
  });
  const execution = await executeTaskRun({
    cwd,
    prompt,
    write: Boolean(options.write),
    session: true
  });
  outputCommandResult(execution.payload, execution.rendered, options.json);
}

function handleRoutingContext(argv) {
  const { options } = parseCommandInput(argv, {
    valueOptions: ["cwd", "kind"],
    booleanOptions: ["json"]
  });
  const cwd = resolveWorkspaceRoot(resolveCommandCwd(options));
  const kind = options.kind || "task";
  const payload = {
    jobId: generateJobId(kind === "task" ? "task" : kind),
    workspaceRoot: cwd,
    ownerSessionId: process.env[SESSION_ID_ENV] ?? "",
    parentThreadId: process.env.CODEX_THREAD_ID ?? ""
  };
  outputCommandResult(payload, `${payload.jobId}\n`, options.json);
}

async function main() {
  const [subcommand, ...argv] = process.argv.slice(2);
  if (!subcommand || subcommand === "-h" || subcommand === "--help") {
    printUsage();
    return;
  }
  const handlers = {
    check: handleCheck,
    setup: handleSetup,
    review: (a) => handleReviewLike("review", a),
    critique: (a) => handleReviewLike("critique", a),
    run: handleRun,
    rescue: (a) => handleRun(a, { forceWrite: true }),
    "run-resume-candidate": handleResumeCandidate,
    import: handleImport,
    status: handleStatus,
    result: handleResult,
    cancel: handleCancel,
    "run-worker": handleRunWorker,
    "background-routing-context": handleRoutingContext
  };
  const handler = handlers[subcommand];
  if (!handler) {
    printUsage();
    process.exitCode = 1;
    return;
  }
  await handler(argv);
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exit(1);
});
