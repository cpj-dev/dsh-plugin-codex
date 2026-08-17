---
name: dsh-runtime
description: Internal contract for invoking the DeepSeek Harness companion from Codex.
user-invocable: false
---

# Runtime contract

- Prefer MCP tools. Every tool requires `cwd`.
- Fallback companion path is resolved from the calling skill's `SKILL.md` (plugin root is two directories above `skills/<name>`). Never require `$PLUGIN_ROOT`.
- Jobs live in `DSH_CODEX_PLUGIN_STATE` or `~/.dsh/codex-plugin`, never `PLUGIN_DATA`.
- Runtime binary is committed `runtimeRef` only. `DSH_BINARY` is setup-only.
- Stop = kill. Broker timeout kills the whole process tree. No mid-run approvals.
- Modes: `standard` (default), `minimal`, `anchored-standard`. Broker mode is locked at spawn.
