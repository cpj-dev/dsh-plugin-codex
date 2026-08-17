---
name: critique
description: Adversarial DeepSeek Harness critique of local changes. Args include --background, --base, --scope, --model, --effort, --mode.
---

# Critique

Prefer MCP `dsh_critique` with `cwd`. Do not modify files.

Fallback:

```
node "<plugin-root>/scripts/dsh-companion.mjs" critique --cwd "<project>" [focus]
```

Plugin root is two directories above `skills/critique`.
