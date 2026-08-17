# dsh-plugin-codex

[English](README.md) | [简体中文](README.zh-CN.md)

Codex-native plugin that runs **DeepSeek Harness** (`dsh`) for review, critique, rescue, and resumable multi-turn work.

Pin: [`@deepseek-ai/dsh@0.1.0-rc.6`](https://www.npmjs.com/package/@deepseek-ai/dsh). Re-verify [docs/dsh-compat.md](docs/dsh-compat.md) on every upgrade.

v1 is **Codex CLI / desktop**, **local or Git marketplace**, **POSIX** (macOS / Linux; Windows via WSL). It is not an IDE extension and does not claim the OpenAI public plugin directory (that path needs remote HTTPS MCP).

Core skills work when hooks are off or untrusted.

## Agent modes

Default is **`standard`**.

| Mode | Tools the model sees |
|---|---|
| **`standard`** (default) | Full dsh-base catalog from request #1. No overlay. |
| `minimal` | bash + `str_replace_editor` for the **whole** run. |
| `anchored-standard` | Those two first. After this session records a `tool/call` **or** `assistant/message`, later assembles restore the full catalog. |

Switch: this run `$dsh:run --mode minimal`; this process `DSH_CODEX_MODE=minimal`; this machine `$dsh:setup --mode anchored-standard`. A live broker keeps the mode it started with. Mismatch → `$dsh:cancel --broker`.

## Quick start

Needs Node >= 20 and a `DEEPSEEK_API_KEY`. `$dsh:setup` also needs Node >= 22.19 (or >= 24), `npm`, and `pnpm` (`corepack enable`).

```bash
codex plugin marketplace add <this-repo>
codex plugin add dsh@dsh-plugin-codex
# start a new Codex thread
$dsh:setup
$dsh:check
$dsh:review
```

Already have a built [deepseek-harness](https://github.com/deepseek-ai/deepseek-harness) checkout? `$dsh:setup --harness <path>`. `DSH_BINARY` is accepted only during setup and is written into `runtimeRef`; later runs ignore the env var.

## Commands

| Skill | MCP | What it does |
|---|---|---|
| `$dsh:check` | `dsh_check` | Readiness probe (committed `runtimeRef`, credentials, broker, mode) |
| `$dsh:setup` | `dsh_setup` | Install the pin and commit `runtimeRef` + a versioned profile |
| `$dsh:review` | `dsh_review` | Read-only review of local git changes |
| `$dsh:critique` | `dsh_critique` | Adversarial design critique |
| `$dsh:rescue` | `dsh_rescue` | Write-capable delegated investigation / fix |
| `$dsh:run` | `dsh_run` | Explicit task (`--write`, `--session`, `--resume`, `--mode`) |
| `$dsh:status` | `dsh_status` | List this workspace's jobs (`--mine` filters by owner session) |
| `$dsh:result` | `dsh_result` | Replay a stored result |
| `$dsh:cancel` | `dsh_cancel` | Cancel a job, stop the broker, or purge |
| `$dsh:import` | `dsh_import` | Experimental: weak-import `--source <file>` |

Every MCP tool requires `cwd` (the project directory). Flags: [docs/commands.md](docs/commands.md). Recovery: [docs/troubleshooting.md](docs/troubleshooting.md).

## Known limitations (v1)

- No mid-run approvals. Permissions are chosen before launch.
- Fresh one-shot runs are not resumable. Only `--session` / `--resume` / `$dsh:import` record a dsh session, and it lives only as long as the broker process.
- Stop = kill. There is no per-turn cancel on the SDK wire.
- `$dsh:import` is a compressed digest, not native history replay, and requires `--source`.
- POSIX only. Unix sockets are a hard limit.
- Hooks are optional UX. Jobs outlive the Codex thread; there is no SessionEnd cancel.

## Docs

Index: [docs/README.md](docs/README.md). Chinese user path: [docs/zh-CN/README.md](docs/zh-CN/README.md).

## Community

- [CONTRIBUTING.md](CONTRIBUTING.md)
- [SUPPORT.md](SUPPORT.md)
- [SECURITY.md](SECURITY.md)
- [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)
- Provenance: [NOTICE](NOTICE)

## License

MIT — see [LICENSE](LICENSE). Redistributors must keep LICENSE and NOTICE.
