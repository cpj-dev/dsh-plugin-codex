# Troubleshooting

[English](troubleshooting.md) | [简体中文](zh-CN/troubleshooting.md)

| Symptom | What to do |
|---|---|
| Jobs or git state appear under the plugin cache | MCP started in the cache. Pass the project as `cwd`. |
| `No committed runtimeRef` | Run `$dsh:setup`. |
| `DSH_BINARY` differs from committed | Runtime still uses `runtimeRef`. Re-run `$dsh:setup` if you meant to recapture the env binary. |
| `ready=false` and `multiTurnReady=false` because of mode | Unset or fix `DSH_CODEX_MODE`. Legal values: `standard`, `minimal`, `anchored-standard`. |
| Broker mode mismatch | `$dsh:cancel --broker`, then rerun. In-memory sessions are discarded. |
| Broker is **poisoned** | `$dsh:cancel --broker` does not reap detached survivors. Confirm those PIDs are dead, then retry. |
| Nothing to review | Working tree / branch diff is empty. |
| Unknown base ref | Pass a real `--base`. The command fails before enqueue. |
| Node too old | Plugin scripts need Node >= 20. The harness needs `^22.19 \|\| >=24`. |
| `dsh plugin add` fails | Install `pnpm` (`corepack enable`). |
| Hooks never fire | Trust them in `/hooks`. Core MCP/skills still work without trust. |
| `plugin_hooks` missing | Removed in Codex CLI 0.147.0. Only `features.hooks` exists. |
| Import failed with no file | `$dsh:import` requires `--source`. It will not pick a transcript. |
| Need to wipe this plugin's profiles | `$dsh:cancel --purge-runtime` after all jobs/brokers for **this** state root are idle. Other `DSH_CODEX_PLUGIN_STATE` prefixes are left alone. |
