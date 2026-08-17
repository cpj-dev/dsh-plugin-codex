# dsh-plugin-codex

[English](README.md) | [简体中文](README.zh-CN.md)

在 Codex 里调用 **DeepSeek Harness** (`dsh`) 做 review、critique、rescue 和可恢复多轮任务的原生插件。

Pin：[`@deepseek-ai/dsh@0.1.0-rc.6`](https://www.npmjs.com/package/@deepseek-ai/dsh)。每次升级先复验 [docs/dsh-compat.md](docs/dsh-compat.md)。

v1 范围：**Codex CLI / 桌面端**、**本地或 Git marketplace**、**POSIX**（macOS / Linux；Windows 用 WSL）。不是 IDE 扩展，也不承诺进入 OpenAI 公开插件目录（那条路径需要远程 HTTPS MCP）。

hooks 未启用或未信任时，核心技能仍可用。

## Agent modes

默认 **`standard`**。

| Mode | 模型看见的工具 |
|---|---|
| **`standard`**（默认） | 从第 1 个 request 起完整 dsh-base 目录。无 overlay。 |
| `minimal` | 整段 run 只有 bash + `str_replace_editor`。 |
| `anchored-standard` | 先只有这两个。本 session 记下 `tool/call` **或** `assistant/message` 后，后续 assemble 恢复全目录。 |

切换：这一次 `$dsh:run --mode minimal`；这一进程 `DSH_CODEX_MODE=minimal`；这台机器 `$dsh:setup --mode anchored-standard`。活着的 broker 锁死启动时的 mode。不一致 → `$dsh:cancel --broker`。

## 快速开始

需要 Node >= 20 和 `DEEPSEEK_API_KEY`。`$dsh:setup` 还需要 Node >= 22.19（或 >= 24）、`npm`、`pnpm`（`corepack enable`）。

```bash
codex plugin marketplace add <this-repo>
codex plugin add dsh@dsh-plugin-codex
# 新开一个 Codex thread
$dsh:setup
$dsh:check
$dsh:review
```

已有编好的 [deepseek-harness](https://github.com/deepseek-ai/deepseek-harness) checkout？`$dsh:setup --harness <path>`。`DSH_BINARY` 只在 setup 时作为候选，写入 `runtimeRef` 后运行时不再读这个环境变量。

## 命令

| Skill | MCP | 作用 |
|---|---|---|
| `$dsh:check` | `dsh_check` | 就绪探针（已提交的 `runtimeRef`、凭证、broker、mode） |
| `$dsh:setup` | `dsh_setup` | 安装 pin 并提交 `runtimeRef` + 版本化 profile |
| `$dsh:review` | `dsh_review` | 只读审查本地 git 改动 |
| `$dsh:critique` | `dsh_critique` | 对抗式设计评审 |
| `$dsh:rescue` | `dsh_rescue` | 可写的调查 / 修复委派 |
| `$dsh:run` | `dsh_run` | 显式任务（`--write`、`--session`、`--resume`、`--mode`） |
| `$dsh:status` | `dsh_status` | 列出该 workspace 的 job（`--mine` 按 owner session 过滤） |
| `$dsh:result` | `dsh_result` | 回放已存结果 |
| `$dsh:cancel` | `dsh_cancel` | 取消 job、停 broker 或清理 |
| `$dsh:import` | `dsh_import` | 实验性：弱导入，必须 `--source <file>` |

每个 MCP 工具都要求 `cwd`（项目目录）。旗标见 [docs/zh-CN/commands.md](docs/zh-CN/commands.md)。排障见 [docs/zh-CN/troubleshooting.md](docs/zh-CN/troubleshooting.md)。

## 已知限制（v1）

- 没有中途 approval。权限在启动前决定。
- 新鲜 one-shot 不可 resume。只有 `--session` / `--resume` / `$dsh:import` 会记下 dsh session，且只在 broker 进程活着时有效。
- Stop = kill。SDK 线上没有 per-turn cancel。
- `$dsh:import` 是压缩摘要，不是原生历史回放，且必须 `--source`。
- 仅 POSIX。unix socket 是硬限制。
- hooks 是可选 UX。后台 job 活过 Codex 线程；没有 SessionEnd 自动取消。

## 文档

索引：[docs/README.md](docs/README.md)。中文用户入口：[docs/zh-CN/README.md](docs/zh-CN/README.md)。

## 社区

- [CONTRIBUTING.zh-CN.md](CONTRIBUTING.zh-CN.md)
- [SUPPORT.zh-CN.md](SUPPORT.zh-CN.md)
- [SECURITY.zh-CN.md](SECURITY.zh-CN.md)
- [CODE_OF_CONDUCT.zh-CN.md](CODE_OF_CONDUCT.zh-CN.md)
- 出处：[NOTICE](NOTICE)

## 许可

MIT — 见 [LICENSE](LICENSE)。再分发须保留 LICENSE 和 NOTICE。

同步日期：2026-08-17
