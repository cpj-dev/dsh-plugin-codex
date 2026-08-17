# Security

[English](SECURITY.md) | [简体中文](SECURITY.zh-CN.md)

## Supported versions

| Version | Supported |
|---|---|
| Latest release | Yes |
| Older releases | No |

## Reporting a vulnerability

Use GitHub's private vulnerability reporting at
https://github.com/cpj-dev/dsh-plugin-codex/security/advisories/new.
Include the affected version, reproduction steps, impact, and any suggested
fix. Do not disclose exploitable details in a public issue.

Maintainers aim to acknowledge a report within three business days.

## Security model

- **Credentials.** The plugin never reads or transmits the contents of
  `DEEPSEEK_API_KEY`. It only probes *where* one exists (env,
  `$DSH_HOME/.credentials.yaml`, `.env`) so `$dsh:check` can report
  readiness. The key is consumed by the Harness processes the plugin
  spawns.
- **Sandboxing.** Reviews and critiques always use `read-only`. Tasks
  default to `read-only` and need `--write` for `workspace-write`. The
  plugin never uses `danger-full-access`.
- **State permissions.** State directories are `0700`. Job, log, result,
  and prompt files are `0600`. They can contain private source.
- **Retention.** Finished jobs older than 14 days can be removed with
  `$dsh:cancel --purge`.
- **Detached processes.** Background workers and the per-workspace broker
  outlive the Codex thread. There is no SessionEnd cancel. Use
  `$dsh:status` / `$dsh:cancel` / `$dsh:cancel --broker`.
- **Network.** `$dsh:setup` runs `npm install` and `dsh plugin add`.
  Other commands spawn local processes; model traffic stays inside dsh.

## Disclosure

After a fix is available, maintainers coordinate disclosure with the
reporter. Reporters are credited when requested.
