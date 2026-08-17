# Broker

[English](broker.md)

One daemon per workspace. Socket path:

`${TMPDIR}/dsh-codex-${uid}/<workspace-hash>.sock`

Parent directory is `0700` and must be owned by the current uid. The socket is `0600`. Before reuse or cleanup, `lstat`: only unlink a socket owned by this user. A regular file or someone else's node is a hard error.

PID and `broker.json` live under `state/<ns>/broker/`. The socket is not stored there.

## Invariants

| Code | Meaning |
|---|---|
| `-32001` | Busy. Only one `run` at a time. |
| `-32002` | `expectedGeneration` does not match the live runtime. |
| `-32003` | Poisoned. Survivor PIDs are reported. Further runs are refused. |

`generation` is `null` when the runtime is dead. A new UUID is minted only after a child successfully starts.

## Timeout (default 20 minutes)

1. Reject the current run.
2. `SIGTERM` the runtime and every descendant (`terminateProcessTree`).
3. Grace period.
4. `SIGKILL` survivors.
5. Wait for `close` and an empty tree.
6. Set `generation` to `null`, clear pending, release busy.
7. If anything is still alive: enter `poisoned` and record survivor PIDs. `$dsh:cancel --broker` stops the daemon only; it does not clear detached survivors.

Mode, sandbox (`DSH_PERMISSION_MODE`), model, and effort are composed at spawn and locked. A later run that wants a different value is refused; `$dsh:cancel --broker` is required. There is no SessionEnd shutdown.

The socket file name includes an 8-character state-root prefix plus the workspace hash so two `DSH_CODEX_PLUGIN_STATE` values for the same repo do not share a socket.
