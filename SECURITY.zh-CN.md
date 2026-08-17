# 安全

[English](SECURITY.md) | [简体中文](SECURITY.zh-CN.md)

## 支持的版本

| 版本 | 支持 |
|---|---|
| 最新发布 | 是 |
| 更旧版本 | 否 |

## 报告漏洞

请使用 GitHub 私有漏洞报告：
https://github.com/cpj-dev/dsh-plugin-codex/security/advisories/new。
写明受影响版本、复现步骤、影响和建议修复。不要在公开 Issue 里披露可利用细节。

维护者目标是三个工作日内确认收到。

## 安全模型

- **凭据。** 插件从不读取或传输 `DEEPSEEK_API_KEY` 的内容，只探测它存在于何处，供 `$dsh:check` 报告就绪。密钥由插件拉起的 Harness 进程消费。
- **沙箱。** review / critique 永远是 `read-only`。任务默认 `read-only`，要改仓库才 `--write`。插件从不使用 `danger-full-access`。
- **权限位。** 状态目录 `0700`。job / log / result / prompt 文件 `0600`。其中可能含私有源码。
- **保留期。** 超过 14 天的终态 job 可用 `$dsh:cancel --purge` 清理。
- **脱离进程。** 后台 worker 和 per-workspace broker 活过 Codex 线程。没有 SessionEnd 取消。用 `$dsh:status` / `$dsh:cancel` / `$dsh:cancel --broker`。
- **网络。** `$dsh:setup` 会跑 `npm install` 和 `dsh plugin add`。其它命令只拉起本机进程；模型流量留在 dsh 内。

同步日期：2026-08-17
