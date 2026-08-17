# Architecture

[English](architecture.md)

Skill is the user surface. MCP is the typed execution surface. `dsh-companion.mjs` is the only implementation. Facts about DeepSeek Harness live in [dsh-compat.md](dsh-compat.md).

```
$user: $dsh:review --background
        → skills/review/SKILL.md
           ├─ MCP dsh_review({ cwd, background })
           └─ fallback: node <plugin-root>/scripts/dsh-companion.mjs
                ├─ one-shot: dsh --profile headless --patch … -- "prompt"
                └─ multi-turn: dsh-broker.mjs + SDK JSON-RPC
```

Background jobs are a detached companion `run-worker`. They are not host `spawn_agent` (that sendbird/cc-plugin-codex path is packaging inspiration only; a host subagent cannot outlive the thread or own `runtimeStateRoot` jobs). `--wait` / `--background` stay on the host side.

Two drive paths, same overlays (`unattended`, optional `mode`, optional `model`):

1. Headless one-shot. No `--resume`.
2. Per-workspace broker owning one `dsh --profile <runtimeRef.profileName>` process.

Isolation from dsh-plugin-cc: different state root (`~/.dsh/codex-plugin`), different profile namespace (`dsh-codex-<hash>-…`), different socket dir (`${TMPDIR}/dsh-codex-${uid}/`), different managed marker. The same `dsh` binary may be reused; profiles, brokers, and jobs must not be.

`runtimeRef` is the only runtime identity. `PLUGIN_DATA` is hook metadata only. See [state-and-jobs.md](state-and-jobs.md) and [broker.md](broker.md).
