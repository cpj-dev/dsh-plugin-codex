---
name: cancel
description: Cancel a DeepSeek Harness job, stop the broker, or purge expired records.
---

Prefer MCP `dsh_cancel`. Companion: `--broker` stops the daemon (discards in-memory sessions). `--purge` deletes finished jobs older than 14 days. `--purge-runtime` / `purgeRuntime=true` only cleans this state-root namespace, holds the setup lock, and refuses while jobs are active or the broker is live.
