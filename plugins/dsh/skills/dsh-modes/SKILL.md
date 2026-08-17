---
name: dsh-modes
description: DeepSeek Harness agent modes for this plugin.
user-invocable: false
---

| Mode | Tools |
|---|---|
| standard (default) | Full dsh-base catalog from request 1 |
| minimal | bash + str_replace_editor for the whole run |
| anchored-standard | Those two first; after a durable tool/call or assistant/message, later assembles restore the full catalog |

Broker keeps the mode it started with. Mismatch → `$dsh:cancel --broker`.
