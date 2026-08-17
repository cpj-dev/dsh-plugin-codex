# 命令参考

[English](../commands.md) | [简体中文](commands.md)

权威旗标以 [英文 commands.md](../commands.md) 为准。下面是用户入口对照。

| Skill | MCP | 作用 |
|---|---|---|
| `$dsh:check` | `dsh_check` | 就绪探针 |
| `$dsh:setup` | `dsh_setup` | 安装 pin 并提交 `runtimeRef` |
| `$dsh:review` | `dsh_review` | 只读审查 |
| `$dsh:critique` | `dsh_critique` | 对抗式评审 |
| `$dsh:rescue` | `dsh_rescue` | 可写委派 |
| `$dsh:run` | `dsh_run` | 显式任务 |
| `$dsh:status` | `dsh_status` | 默认列出该 workspace；`--mine` 需要 `DSH_CODEX_SESSION_ID`，否则报错 |
| `$dsh:result` | `dsh_result` | 回放结果 |
| `$dsh:cancel` | `dsh_cancel` | `--broker` / `--purge` / `--purge-runtime` |
| `$dsh:import` | `dsh_import` | 实验性，必须 `--source` |

公共旗标：`--json` `--cwd` `--model` `--effort` `--mode` `--wait`/`--background`。review 另有 `--base` `--scope`。run/rescue 另有 `--write` `--session` `--resume` `--fresh`（`--fresh` 压过 `--session`/`--resume`）`--prompt-file` `--timeout-ms`。`--wait` 对 run/rescue 同样有效，会取消 `--background`。

每个 MCP 工具都要传项目 `cwd`。

同步日期：2026-08-17
