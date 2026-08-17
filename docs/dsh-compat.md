# DSH and Codex host compatibility

[English](dsh-compat.md) | [简体中文](zh-CN/README.md)

Frozen coordinates for this release. Re-verify every row before changing plugin code. Chinese user docs live under [zh-CN/](zh-CN/README.md); this pin table is English-only.

## Pins

| Artifact | Frozen value | Verification |
|---|---|---|
| `@deepseek-ai/dsh` | npm `0.1.0-rc.6` tarball | `npm view @deepseek-ai/dsh version` |
| `@deepseek-ai/dsh-sdk-jsonrpc-server` | exact `0.1.0-rc.6` (not `latest`) | `npm view @deepseek-ai/dsh-sdk-jsonrpc-server dist-tags` — `latest` has been `0.0.1-rc.5` while `next` was `0.1.0-rc.6` |
| SDK server peers | same pin + `@deepseek-ai/cordis@^4.0.1` | `npm view @deepseek-ai/dsh-sdk-jsonrpc-server@0.1.0-rc.6 peerDependencies` |
| Port source | `cpj-dev/dsh-plugin-cc@c9bb7df` | do not follow floating `main` |
| Mode protocol source | `xiaobright/dsh-anchored-standard@0a38616` | assemble-filter / promotion only |
| Host baseline | Codex CLI `0.147.0` | `features.hooks` stable/true; `plugin_hooks` removed/false |

Do not treat GitHub `deepseek-harness` `master` as this pin. Its source version field may still say rc.5.

## Host facts (Codex)

| Fact | Consumed by |
|---|---|
| Plugin entry is `.codex-plugin/plugin.json` with `skills` / `mcpServers` | packaging |
| `$PLUGIN_DATA` / `$PLUGIN_ROOT` are guaranteed only in hook processes | `paths.mjs` — jobs never use `PLUGIN_DATA` |
| MCP starts from the plugin cache; `cwd` is required | MCP server |
| `features.hooks` is the only hook feature flag | setup/check |
| Users must trust hooks via `/hooks` | setup copy |
| Local stdio MCP is for CLI/desktop marketplaces, not the public directory | README |

## DSH facts used by this plugin

| Fact | Consumed by |
|---|---|
| `dsh --version` exits 0 | availability |
| `dsh --profile <name> --dump-config` composes without booting | profile probe |
| `dsh plugin --profile <name> add <spec...>` creates a missing profile and forwards to pnpm | setup |
| New profile `cordis.patch.yml` seeds `[]`; appending a block after that line is invalid YAML | managed patch writer |
| `DEEPSEEK_API_KEY` from env, `$DSH_HOME/.credentials.yaml`, or `.env` | auth probe |
| Harness Node `^22.19 \|\| >=24` | `selectHarnessNode` |
| Headless has no `--resume`; stdout is the last assistant message | `runHeadlessAgent` |
| SDK JSON-RPC is newline JSON-RPC on stdio; no cancel on the wire | broker |
| Approval `ask` fails closed unattended; permission-presets require a matching preset | unattended overlay |
| `DSH_TOOLS_MODE` flips Code Mode; strip it from every spawn | `runHeadlessAgent`, broker |

## PR0 probes (this repo)

Covered by `npm test` without an API key:

- MCP `cwd` required; jobs stay in `runtimeStateRoot`
- unset `PLUGIN_DATA` / `PLUGIN_ROOT` still uses `~/.dsh/codex-plugin` (or `DSH_CODEX_PLUGIN_STATE`)
- hook with `PLUGIN_DATA` sees the same job (no split-brain)
- `plugin.json` has no `hooks` / `plugin_hooks` field
- workspace root / subdirectory / symlink share one state namespace
- setup lock is on `DSH_HOME/.locks/` and serializes two state roots
- socket helper refuses to unlink a regular file
- `runtimeRef` ignores ambient `DSH_BINARY`

A live one-shot smoke (`dsh --profile headless`) needs `DEEPSEEK_API_KEY` and is not part of `npm test`.

Upgrade procedure: re-run every verification command in this file, then change code in the same commit.
