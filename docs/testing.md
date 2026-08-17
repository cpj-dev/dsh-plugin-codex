# Testing

[English](testing.md)

```bash
npm test
npm run check   # version sync + tests
```

`npm test` is pure Node: no network, no API key, no real dsh. Tests isolate `DSH_CODEX_PLUGIN_STATE` / `DSH_HOME` / `TMPDIR` and must not touch `~/.dsh/codex-plugin`.

Current files: `tests/args.test.mjs` (argv + mode resolution), `tests/paths.test.mjs` (workspace namespace; jobs never under `PLUGIN_DATA`), `tests/runtime-ref.test.mjs` (`DSH_BINARY` ignored after commit; mode overlays), `tests/version-sync.test.mjs` (`package.json` === `plugin.json`; marketplace has no `version`).

When a later test needs a binary, point `DSH_BINARY` at a fake wrapper **only during setup** so it is captured into `runtimeRef`. Run / broker / worker then use that committed path.

PR0 real one-shot smoke needs `DEEPSEEK_API_KEY` and is not part of `npm test`.
