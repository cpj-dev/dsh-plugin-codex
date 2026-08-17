---
name: dsh-routing
description: When Codex should call DeepSeek Harness versus handle work itself.
user-invocable: false
---

- Review of the current diff → `dsh_review`
- Challenge design/tradeoffs → `dsh_critique`
- Investigate or implement → `dsh_rescue` / `dsh_run --write`
- Multi-turn continue → `dsh_run` with `resume=true` only if `run-resume-candidate` is available
- Tiny one-line edits stay in Codex
