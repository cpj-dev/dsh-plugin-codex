---
name: review
description: Read-only DeepSeek Harness review of local git changes. Args include --background, --base, --scope, --model, --effort, --mode.
---

# Review

Prefer MCP `dsh_review` with `cwd` = project directory.

This skill does not modify files. If the user wants implementation, use `$dsh:rescue` instead. For design challenge, use `$dsh:critique`.

Fallback companion (plugin root = two directories above `skills/review`):

```
node "<plugin-root>/scripts/dsh-companion.mjs" review --cwd "<project>"
```

`--background` / `--wait` stay on this side. Return companion/MCP output verbatim. Point setup failures at `$dsh:setup`.
