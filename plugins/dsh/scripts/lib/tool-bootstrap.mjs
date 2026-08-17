/**
 * Anchored-standard bootstrap — inserted via `--patch`.
 * SPDX-License-Identifier: MIT
 * Mechanism reimplemented from xiaobright/dsh-anchored-standard (MIT).
 */

import { appendSnapshot, snapshotFromAssembleAndRequest, SNAPSHOT_FILE_ENV } from "./request-snapshot.mjs";

export const name = "dsh-plugin-codex-tool-bootstrap";
export const inject = [];
export const RL_PERSONA = "You are a helpful software engineer assistant.";
export const BOOTSTRAP_TOOLS = ["bash", "str_replace_editor"];
export const DEFAULT_SUPPRESSED_SOURCES = ["agent-instructions", "skill-catalog"];
export const COMPLETE_SECTION_NAME = "dsh-plugin-codex:persona";
export const PROMOTE_EVENTS = {
  either: ["tool/call", "assistant/message"],
  "tool-call": ["tool/call"],
  "assistant-message": ["assistant/message"]
};

const ALLOWED_KEYS = new Set(["bootstrapTools", "promoteOn", "suppressedContextSources", "persona"]);

function stringList(value, field, fallback) {
  if (value === undefined) {
    return [...fallback];
  }
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || item.length === 0)) {
    throw new TypeError(`${name}: ${field} must be an array of non-empty strings`);
  }
  return [...new Set(value)];
}

function parsePromoteOn(value) {
  if (value === undefined || value === "either") {
    return PROMOTE_EVENTS.either;
  }
  if (value === "tool-call" || value === "assistant-message") {
    return PROMOTE_EVENTS[value];
  }
  throw new TypeError(
    `${name}: promoteOn must be one of "either", "tool-call", "assistant-message"; got ${JSON.stringify(value)}`
  );
}

function parsePersona(value) {
  if (value === undefined) {
    return RL_PERSONA;
  }
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError(`${name}: persona must be a non-empty string`);
  }
  return value;
}

export function isPromoted(events, promoteEvents = PROMOTE_EVENTS.either) {
  if (!Array.isArray(events) || promoteEvents.length === 0) {
    return false;
  }
  const wanted = new Set(promoteEvents);
  return events.some((event) => wanted.has(event?.type));
}

export function promotionStatus(agent, promoteEvents = PROMOTE_EVENTS.either) {
  return { promoted: isPromoted(agent?.session?.events, promoteEvents) };
}

export function applyCompletePersona(assembled, persona = RL_PERSONA) {
  if (!assembled || typeof assembled !== "object") {
    return assembled;
  }
  const next = { name: COMPLETE_SECTION_NAME, order: 0, text: persona, complete: true };
  return { ...assembled, sections: [next] };
}

export function filterAssembledTools(assembled, keepNames) {
  if (!assembled || typeof assembled !== "object" || !Array.isArray(assembled.tools)) {
    return assembled;
  }
  const keep = new Set(keepNames);
  return { ...assembled, tools: assembled.tools.filter((tool) => keep.has(tool?.name)) };
}

export function filterPreStepMessages(decision, { promoted, suppressedSources }) {
  if (promoted || !decision || decision.kind === "reject" || !Array.isArray(decision.messages)) {
    return decision;
  }
  const blocked = new Set(suppressedSources);
  if (blocked.size === 0) {
    return decision;
  }
  const kept = decision.messages.filter((message) => {
    const kind = message?.source?.kind;
    return typeof kind !== "string" || !blocked.has(kind);
  });
  return kept.length === decision.messages.length ? decision : { ...decision, messages: kept };
}

export function toolNameFromExecutePayload(payload) {
  if (typeof payload === "string") {
    return payload;
  }
  if (!payload || typeof payload !== "object") {
    return "";
  }
  const candidates = [payload.name, payload.toolName, payload.tool?.name, payload.call?.name];
  return candidates.find((value) => typeof value === "string" && value.length > 0) ?? "";
}

export function shouldRejectHiddenTool(toolName, { promoted, visibleTools }) {
  if (promoted || !toolName) {
    return false;
  }
  return !visibleTools.has(toolName);
}

export function hiddenToolDeny(toolName) {
  return { kind: "deny", reason: `${name}: hidden tool "${toolName}" rejected during bootstrap` };
}

function sessionOf(payload, context) {
  return payload?.agent ?? context?.agent ?? payload;
}

export function phaseKey(agent) {
  if (!agent || typeof agent !== "object") {
    return null;
  }
  const session = agent.session;
  return session && typeof session === "object" ? session : agent;
}

function sessionEventArgs(first, second) {
  if (second && typeof second === "object" && typeof second.type === "string") {
    return { session: first, event: second };
  }
  if (first && typeof first === "object" && typeof first.type === "string") {
    return { session: first.session ?? first, event: first };
  }
  return { session: first, event: second };
}

export function requestFromHeader(header) {
  if (!header || typeof header !== "object") {
    return null;
  }
  const config = header.config && typeof header.config === "object" ? header.config : null;
  return {
    model: config?.model ?? header.model ?? null,
    maxTokens: config?.maxTokens ?? header.maxTokens ?? header.max_tokens ?? null,
    reasoningEffort: config?.reasoningEffort ?? header.reasoningEffort ?? null,
    messages: header.messages,
    tools: Array.isArray(header.tools) ? header.tools : null,
    config
  };
}

function registerCompletePersona(ctx, persona, warnOnce) {
  try {
    ctx.inject(["systemPrompt"], function registerPersonaSection(scoped) {
      try {
        scoped.systemPrompt.section({
          name: COMPLETE_SECTION_NAME,
          order: 0,
          text: persona,
          complete: true
        });
      } catch (error) {
        warnOnce(`${name}: systemPrompt.section complete persona failed: ${String(error?.message ?? error)}`);
      }
    });
  } catch (error) {
    warnOnce(`${name}: could not request systemPrompt, keeping the composed persona: ${String(error?.message ?? error)}`);
  }
}

function createTurnCounter() {
  const turns = new WeakMap();
  return (agent) => {
    const key = phaseKey(agent);
    if (!key) {
      return 1;
    }
    const turn = (turns.get(key) ?? 0) + 1;
    turns.set(key, turn);
    return turn;
  };
}

export function apply(ctx, config) {
  const source = config === undefined ? {} : config;
  if (typeof source !== "object" || source === null || Array.isArray(source)) {
    throw new TypeError(`${name}: config must be an object`);
  }
  const unknown = Object.keys(source).filter((key) => !ALLOWED_KEYS.has(key));
  if (unknown.length > 0) {
    throw new TypeError(
      `${name}: unknown config key(s) ${unknown.join(", ")} — allowed: ${[...ALLOWED_KEYS].sort().join(", ")}`
    );
  }

  const bootstrapTools = stringList(source.bootstrapTools, "bootstrapTools", BOOTSTRAP_TOOLS);
  const promoteEvents = parsePromoteOn(source.promoteOn);
  const suppressedSources = stringList(
    source.suppressedContextSources,
    "suppressedContextSources",
    DEFAULT_SUPPRESSED_SOURCES
  );
  const persona = parsePersona(source.persona);
  const visible = new Set(bootstrapTools);
  const nextTurn = createTurnCounter();
  const phaseBySession = new WeakMap();
  const pendingBySession = new WeakMap();
  const headerBySession = new WeakMap();

  let warned = false;
  const warnOnce = (message) => {
    if (warned) {
      return;
    }
    warned = true;
    try {
      ctx.logger.warn(message);
    } catch {
      // ignore
    }
  };

  registerCompletePersona(ctx, persona, warnOnce);

  const listen = (event, fn, options) => {
    try {
      ctx.on(event, fn, options);
    } catch (error) {
      warnOnce(`${name}: failed to listen for ${event}: ${String(error?.message ?? error)}`);
    }
  };

  const freezePhase = (agent, promoted) => {
    const key = phaseKey(agent);
    const phase = { promoted: Boolean(promoted) };
    if (key) {
      phaseBySession.set(key, phase);
    }
    return phase;
  };

  const frozenPhase = (agent) => {
    const key = phaseKey(agent);
    if (key && phaseBySession.has(key)) {
      return phaseBySession.get(key);
    }
    return promotionStatus(agent, promoteEvents);
  };

  const clearPhase = (sessionLike) => {
    if (!sessionLike || typeof sessionLike !== "object") {
      return;
    }
    if (phaseBySession.has(sessionLike)) {
      phaseBySession.delete(sessionLike);
    }
    const key = phaseKey(sessionLike);
    if (key) {
      phaseBySession.delete(key);
    }
  };

  const replacePending = (agent, value) => {
    const key = phaseKey(agent);
    if (!key) {
      return;
    }
    pendingBySession.set(key, value);
  };

  const stashPending = (agent, patch) => {
    const key = phaseKey(agent);
    if (!key) {
      return;
    }
    pendingBySession.set(key, { ...(pendingBySession.get(key) ?? {}), ...patch });
  };

  const writeSnapshot = (agent, snapshotSource, extra = {}) => {
    const dest = process.env[SNAPSHOT_FILE_ENV];
    if (!dest) {
      return;
    }
    const key = phaseKey(agent);
    const stashed = (key && pendingBySession.get(key)) ?? {};
    try {
      const request = extra.request ?? stashed.request ?? null;
      const assembled = extra.assembled ?? stashed.assembled ?? null;
      const withHeaderTools =
        snapshotSource === "request" &&
        request &&
        Array.isArray(request.tools) &&
        assembled &&
        typeof assembled === "object"
          ? { ...assembled, tools: request.tools }
          : assembled;
      appendSnapshot(
        dest,
        snapshotFromAssembleAndRequest({
          assembled: withHeaderTools,
          request: snapshotSource === "request" ? request : null,
          messages: extra.messages ?? stashed.messages ?? null,
          turn: extra.turn ?? stashed.turn ?? 1,
          promoted: extra.promoted ?? stashed.promoted ?? null,
          source: snapshotSource
        })
      );
    } catch {
      // never brick a turn
    }
  };

  listen(
    "system-prompt/assemble",
    async (_assembly, context, next) => {
      const assembled = await next();
      try {
        const agent = sessionOf(null, context);
        const { promoted } = freezePhase(agent, promotionStatus(agent, promoteEvents).promoted);
        let nextAssembled = applyCompletePersona(assembled, persona);
        if (!promoted) {
          nextAssembled = filterAssembledTools(nextAssembled, bootstrapTools);
        }
        const turn = nextTurn(agent);
        replacePending(agent, { assembled: nextAssembled, promoted, turn });
        return nextAssembled;
      } catch (error) {
        warnOnce(`${name}: assemble filter failed, exposing the full catalog: ${String(error?.message ?? error)}`);
        return assembled;
      }
    },
    { prepend: true }
  );

  listen(
    "agent/pre-step",
    async ({ agent }, next) => {
      const decision = await next();
      try {
        const { promoted } = frozenPhase(agent);
        const filtered = filterPreStepMessages(decision, { promoted, suppressedSources });
        stashPending(agent, { messages: filtered?.messages, promoted });
        writeSnapshot(agent, "pre-step", { messages: filtered?.messages, promoted });
        return filtered;
      } catch (error) {
        warnOnce(`${name}: pre-step filter failed, keeping injected context: ${String(error?.message ?? error)}`);
        return decision;
      }
    },
    { prepend: true }
  );

  const guardExecute = async (payload, next) => {
    const toolName = toolNameFromExecutePayload(payload);
    const { promoted } = frozenPhase(sessionOf(payload));
    if (shouldRejectHiddenTool(toolName, { promoted, visibleTools: visible })) {
      return hiddenToolDeny(toolName);
    }
    return next();
  };
  listen("tools/pre-execute", guardExecute, { prepend: true });

  listen("session/event", (first, second) => {
    const { session, event } = sessionEventArgs(first, second);
    const type = event?.type;
    const agent = session?.events ? { session } : session;
    if (type === "step/end") {
      const key = phaseKey(agent);
      const request = key ? (headerBySession.get(key) ?? null) : null;
      if (request) {
        writeSnapshot(agent, "request", { request });
      }
      clearPhase(session);
      return;
    }
    if (type !== "request/header") {
      return;
    }
    const header = event.data?.header ?? event.data ?? event;
    const request = requestFromHeader(header);
    const key = phaseKey(agent);
    if (key) {
      headerBySession.set(key, request);
    }
  });
}
