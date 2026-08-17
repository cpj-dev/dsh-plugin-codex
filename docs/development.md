# Development

[English](development.md)

- Zero runtime npm dependencies. Plugin scripts run on Node >= 20.
- DSH facts live in `plugins/dsh/scripts/lib/dsh.mjs`, `dsh-broker.mjs`, `tool-bootstrap.mjs`, `request-snapshot.mjs`, and `docs/dsh-compat.md`.
- Companion stdout is the user result or `--json`. Progress goes to stderr.
- Versions: `package.json` and `plugins/dsh/.codex-plugin/plugin.json` only.

## Add a user action

1. Implement a companion subcommand.
2. Expose an MCP tool with required `cwd` and honest annotations.
3. Add a short skill that prefers MCP and falls back by resolving plugin root from `SKILL.md`.
4. Document flags in [commands.md](commands.md) and the README table in the same change.

## Release checklist

1. Re-verify [dsh-compat.md](dsh-compat.md).
2. `npm test`.
3. Bump the two version fields together.
4. Update `CHANGELOG.md`.
5. Keep English and Chinese user pages in sync.
