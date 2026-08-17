# Contributing

[English](CONTRIBUTING.md) | [简体中文](CONTRIBUTING.zh-CN.md)

- [docs/development.md](docs/development.md) — zero dependencies, DSH knowledge boundary, how to add a skill/MCP tool, release checklist.
- [docs/testing.md](docs/testing.md) — test policy and fixtures.
- [docs/dsh-compat.md](docs/dsh-compat.md) — every DeepSeek Harness / Codex host assumption.

Ground rules:

1. `npm test` green before and after your change (pure Node, no network).
2. Code and docs change in the same commit.
3. No npm dependencies.
4. Keep `package.json` and `plugins/dsh/.codex-plugin/plugin.json` versions identical. The local marketplace entry has **no** version field.
5. Credit third-party provenance in [NOTICE](NOTICE).

## Before opening a change

1. Search existing issues.
2. For a behavior change, open an issue first.
3. Vulnerabilities go through [SECURITY.md](SECURITY.md), not a public issue.

## Workflow

```bash
git clone https://github.com/cpj-dev/dsh-plugin-codex.git
cd dsh-plugin-codex
npm test
```

There is no install step.

## Documentation

English is the technical source. Simplified Chinese mirrors user, contributor, support, security, and conduct pages. Identifiers stay English. Update both languages in the same pull request when user-visible behavior changes.

By participating you agree to [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
