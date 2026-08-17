# Agent notes

- Zero runtime npm dependencies. Plugin scripts run on Node >= 20.
- DSH facts live in `plugins/dsh/scripts/lib/dsh.mjs`, the broker, mode bootstrap, and `docs/dsh-compat.md`.
- Companion stdout is the user result or `--json`. Progress goes to stderr.
- Behavior and docs change in the same PR.
- Keep `package.json` and `plugins/dsh/.codex-plugin/plugin.json` versions identical.
