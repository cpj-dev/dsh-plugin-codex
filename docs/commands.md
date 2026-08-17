# Command reference

[English](commands.md) | [简体中文](zh-CN/commands.md)

Every `$dsh:*` skill maps to one `dsh-companion.mjs` subcommand and one MCP tool. This page is the flag authority. All commands accept `--json` and `--cwd <dir>`. MCP tools require `cwd`.

## Agent mode

| Mode | Default? | What the model sees |
|---|---|---|
| `standard` | **yes** | Full dsh-base catalog from request #1. No overlay. |
| `minimal` | no | bash + `str_replace_editor` for the whole run. Extra tools cannot appear later. |
| `anchored-standard` | no | Those two tools until **this session** records a durable `tool/call` or `assistant/message`; later assembles restore the full catalog. |

Resolution: per-run `--mode` > `DSH_CODEX_MODE` > `$dsh:setup --mode` > built-in `standard`. A broker composes its mode, sandbox, model, and effort at spawn and keeps them. A later run that resolves a different value errors and names `$dsh:cancel --broker`. `--resume --mode` is ignored. Inherited `DSH_TOOLS_MODE` is stripped from every dsh spawn. The result footer prints the broker's actual sandbox, not the request flag.

Default model is `deepseek-v4-pro` with effort `max`.

## `$dsh:check` → `dsh_check` → `check`

Read-only probe: Node, committed `runtimeRef`, credentials, profile, broker, effective mode and its source. Ambient `DSH_BINARY` that differs from the commit is reported; runtime still uses the commit. An illegal `DSH_CODEX_MODE` fails both `ready` and `multiTurnReady`. Does not install anything. Check does not create state directories.

## `$dsh:setup` → `dsh_setup` → `setup`

| Flag | Meaning |
|---|---|
| *(none)* | Install `@deepseek-ai/dsh@0.1.0-rc.6` into an immutable `installs/<id>/`, materialize a versioned profile, commit `runtimeRef` by renaming `config.json` |
| `--harness <checkout>` | Use a built DeepSeek Harness checkout (dev mode). Identity includes `git HEAD` + `apps/cli/lib` digest |
| `--mode <m>` | Persist `defaultMode` in the same config commit |
| `--enable-review-gate` / `--disable-review-gate` | Persist the optional Stop review gate |

`DSH_BINARY` is only a setup candidate. Setup holds `<DSH_HOME>/.locks/dsh-plugin-codex.setup.lock`. Failure deletes only uncommitted candidates created by this owner token. v1 does not auto-GC profiles.

## `$dsh:review` / `$dsh:critique`

| Flag | Meaning |
|---|---|
| free text | focus |
| `--base <ref>` | branch review against this ref |
| `--scope auto\|working-tree\|branch` | `auto` prefers a dirty working tree |
| `--model`, `--effort`, `--mode` | per-run overlays |
| `--background` / `--wait` | host-side only; never forwarded to dsh |
| `--timeout-ms <n>` | one-shot watchdog (default 20 minutes) |

Read-only sandbox. Empty diffs and unknown `--base` fail before enqueue. Critique asks for JSON matching `schemas/review-output.schema.json` and falls back to raw text.

## `$dsh:run` / `$dsh:rescue`

| Flag | Meaning |
|---|---|
| text / `--prompt-file` / stdin | the task |
| `--write` | `workspace-write` (default `read-only`) |
| `--session` | broker path; records a resumable dsh session |
| `--resume`, `--resume-last` | continue the latest recorded session if the live generation matches |
| `--fresh` | force one-shot; overrides `--session` / `--resume` |
| `--mode` | ignored on resume |
| `--background` / `--wait` | host-side only; `--wait` keeps the run in the foreground |
| `--timeout-ms <n>` | one-shot watchdog and broker turn timeout (default 20 minutes; positive integer) |

`$dsh:rescue` is `$dsh:run --write` shaped for delegated investigation.

## `$dsh:import` → `dsh_import` (experimental)

Requires `--source <file>`. No cwd / hook auto-selection. Empty or missing file exits non-zero. Weak digest into a broker session.

## `$dsh:status` / `$dsh:result`

`status` lists **this workspace**. `--mine` requires `DSH_CODEX_SESSION_ID` and errors instead of silently listing every job. Dead pids render as `stale`. `--wait` polls until listed jobs leave `queued`/`running`. `result` replays stored rendered output and marks the job viewed.

## `$dsh:cancel`

| Flag | Meaning |
|---|---|
| `[job-id]` | claim then kill the process tree |
| `--broker` | stop the daemon (in-memory sessions are lost) |
| `--purge` | delete finished jobs older than 14 days |
| `--purge-runtime` | setup lock; only this state-root profile prefix; refuses if any job/broker in this root is active; clears `runtimeRef` |

A finished job cannot be cancelled. A `stale` job is marked cancelled without signalling.

## Environment forwarded on the MCP/run path

`DEEPSEEK_API_KEY`, `DSH_CODEX_MODE`, `DSH_CODEX_PLUGIN_STATE`, `DSH_HOME`.

Not read on the run path: `DSH_BINARY`, `PLUGIN_DATA`, `PLUGIN_ROOT`.
