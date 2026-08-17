---
name: run
description: Run a DeepSeek Harness task. Default read-only. Supports --write, --session, --resume, --resume-last, --fresh, --prompt-file, --timeout-ms, --model, --effort, --mode, --background.
---

# Run

Prefer MCP `dsh_run` with required `cwd`. Default sandbox is read-only; set `write=true` to edit.

`--resume` continues the latest broker session when the live generation matches. Do not invent a session.

Fallback companion from this file's plugin root (two directories above `skills/run`).
