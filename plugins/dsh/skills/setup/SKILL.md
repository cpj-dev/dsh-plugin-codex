---
name: setup
description: Install the pinned DeepSeek Harness CLI and commit runtimeRef for this machine.
---

# DeepSeek Harness setup

Prefer MCP `dsh_setup` with required `cwd`. Optional `harness` and `mode`. Companion also accepts `--enable-review-gate` (optional Stop review gate; users still trust hooks in `/hooks`).

Fallback: from this SKILL.md, plugin root is two directories above `skills/setup`.

```
node "<plugin-root>/scripts/dsh-companion.mjs" setup --cwd "<project>"
```

Hooks are optional. If the user wants unread reminders, tell them to trust hooks in `/hooks`. Do not write hook trust hashes. Present stdout verbatim.
