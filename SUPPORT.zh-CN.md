# 支持

[English](SUPPORT.md) | [简体中文](SUPPORT.zh-CN.md)

## 去哪求助

- 先跑 `$dsh:check` 并阅读 [docs/zh-CN/troubleshooting.md](docs/zh-CN/troubleshooting.md)。
- 可复现缺陷用 bug 模板。
- 范围明确的增强用 feature 模板。
- 同样行为在插件外也能复现时，走 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 渠道。

## 支持边界

当前是预览 pin（`@deepseek-ai/dsh@0.1.0-rc.6`）。支持 README 所列 POSIX 系统上的最新插件版本，以及该 pin。本插件不管理 DeepSeek 账号、账单或 API key。

不在范围内：自定义 Harness fork、未 pin 的 commit、模型输出质量、供应商故障、DeepSeek 账号代管、以及一般 Codex 产品问题。Windows 除 WSL 外不在范围内。

求助时请附脱敏的 `$dsh:check` 输出、完整命令、版本、操作系统、job id、相关日志和最小复现。

安全问题走 [SECURITY.zh-CN.md](SECURITY.zh-CN.md)。

同步日期：2026-08-17
