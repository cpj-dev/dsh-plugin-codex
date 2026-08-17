# Changelog

## 0.1.0 — 2026-08-17

Initial Codex-native plugin.

- Pin `@deepseek-ai/dsh@0.1.0-rc.6` and `@deepseek-ai/dsh-sdk-jsonrpc-server@0.1.0-rc.6` plus published peers.
- Skills + MCP: `$dsh:check` / `setup` / `review` / `critique` / `rescue` / `run` / `status` / `result` / `cancel`.
- Committed `runtimeRef` is the only runtime identity. `DSH_BINARY` is setup-only.
- Versioned exclusive profile `dsh-codex-<state-root-hash>-<digest>-<nonce>` and a single `config.json` commit.
- Per-workspace broker with generation, busy, timeout process-tree kill, and poisoned survivors.
- Agent modes: `standard` (default), `minimal`, `anchored-standard`.
- Optional hooks (SessionStart, unread reminder, review gate) and experimental `$dsh:import --source`.
- Local / Git marketplace only. POSIX only.
- Cancel records the worker pid + start time and will not revive a cancelled job.
- A live broker rejects mismatched `--write` / `--model` / `--effort`, same as mode.
- One-shot runs honor `--timeout-ms` (default 20 minutes). `--mine` without a session id errors.
- Review skips untracked symlinks that resolve outside the repo. Zombie PIDs are treated as dead.
- `--fresh` forces one-shot. `--wait` is consumed by `$dsh:run` / `$dsh:rescue`.
