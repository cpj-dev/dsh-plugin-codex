# 排障

[English](../troubleshooting.md) | [简体中文](troubleshooting.md)

| 现象 | 处理 |
|---|---|
| job 写到了 plugin cache | MCP 从 cache 启动。给工具传项目 `cwd`。 |
| `No committed runtimeRef` | 跑 `$dsh:setup`。 |
| `DSH_BINARY` 与 commit 不一致 | 运行时仍用 `runtimeRef`。若要改用该二进制，重新 `$dsh:setup`。 |
| 非法 `DSH_CODEX_MODE` | 取消或改成 `standard` / `minimal` / `anchored-standard`。 |
| broker mode 不一致 | `$dsh:cancel --broker` 再跑。内存 session 会丢。 |
| broker **poisoned** | 先确认 survivor PID 已死，再重试。停 broker 清不掉脱离进程。 |
| Nothing to review | diff 是空的。 |
| Unknown base ref | 换一个存在的 `--base`。 |
| Node 太旧 | 插件 >= 20；harness 需要 `^22.19` 或 `>=24`。 |
| `plugin add` 失败 | 安装 `pnpm`（`corepack enable`）。 |
| hooks 不触发 | 在 `/hooks` 里信任。核心路径不依赖 hooks。 |
| import 没文件 | 必须显式 `--source`。 |

同步日期：2026-08-17
