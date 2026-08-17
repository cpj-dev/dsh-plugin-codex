---
name: status
description: List DeepSeek Harness jobs for this workspace, or inspect one job id.
---

Prefer MCP `dsh_status` with `cwd`. Default lists the whole workspace. `mine=true` requires `DSH_CODEX_SESSION_ID`; without it the companion errors instead of listing every job.

Fallback: `node "<plugin-root>/scripts/dsh-companion.mjs" status --cwd "<project>" [job-id]`
