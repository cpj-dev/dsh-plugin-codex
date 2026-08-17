---
name: check
description: Probe whether DeepSeek Harness is installed, authenticated, and ready from Codex.
---

# DeepSeek Harness check

Prefer the MCP tool `dsh_check` with `cwd` set to the project directory.

If MCP is unavailable, resolve the plugin root from this file (two directories above `skills/check`) and run:

```
node "<plugin-root>/scripts/dsh-companion.mjs" check --cwd "<project>"
```

Do not depend on `$PLUGIN_ROOT` or `$PLUGIN_DATA`. Present stdout verbatim. If setup is missing, tell the user to run `$dsh:setup`.
