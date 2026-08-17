---
name: rescue
description: Delegate investigation or a fix to DeepSeek Harness. Write-capable by default.
---

# Rescue

Prefer MCP `dsh_rescue` with `cwd` and `prompt`. Write-capable by default. Companion flags: `--session`, `--resume`, `--resume-last`, `--fresh`, `--prompt-file`, `--timeout-ms`, `--model`, `--effort`, `--mode`, `--background`. Use `background=true` for long work.

Fallback:

```
node "<plugin-root>/scripts/dsh-companion.mjs" rescue --cwd "<project>" <task>
```

Do not implement the task yourself in the main Codex thread when the user asked DeepSeek Harness to own it. Present stdout verbatim.
