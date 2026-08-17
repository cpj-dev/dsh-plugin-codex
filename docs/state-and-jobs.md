# State and jobs

[English](state-and-jobs.md)

```
runtimeStateRoot = DSH_CODEX_PLUGIN_STATE ?? ~/.dsh/codex-plugin
  config.json                 # only atomic commit (tmp + rename)
  bin/dsh                     # dispatcher; reads config only
  installs/<install-id>/      # immutable CLI install
  state/<slug>-<hash16>/
    jobs/
    broker/                   # pid + broker.json
    overlays/
    state.json

resolvedDshHome = DSH_HOME ?? ~/.dsh
  .locks/dsh-plugin-codex.setup.lock
  profiles/dsh-codex-<state-root-hash>-<digest>-<nonce>/

hookMetadataRoot = PLUGIN_DATA   # hook process only
```

Correctness key = `workspaceRoot + jobId`. `ownerSessionId` is optional UX. Background jobs record the worker pid and its process start time; `$dsh:cancel` will not signal a reused pid. `runTrackedJob` activates `queued → running` and refuses if the job is already terminal.

| Path | Lifecycle |
|---|---|
| Foreground | `running → completed \| failed` |
| Background | `queued → running → completed \| failed` |
| Cancel | `cancelled` after a successful claim |
| Dead pid | listed as `stale` |

Directories `0700`, records `0600`. Finished jobs older than 14 days: `$dsh:cancel --purge`. `$dsh:cancel --purge-runtime` deletes only this state-root profile prefix after the setup lock is held and no job/broker in this root is active.

`runtimeRef` snapshots (executable, installId, profileName, digest) are stored on every job and on `broker.json`.
