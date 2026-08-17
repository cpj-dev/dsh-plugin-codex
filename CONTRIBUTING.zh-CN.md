# 贡献指南

[English](CONTRIBUTING.md) | [简体中文](CONTRIBUTING.zh-CN.md)

- [docs/development.md](docs/development.md) — 零依赖、DSH 知识边界、如何加 skill/MCP、发布清单。
- [docs/testing.md](docs/testing.md) — 测试策略。
- [docs/dsh-compat.md](docs/dsh-compat.md) — 每一条 DeepSeek Harness / Codex 宿主假设。

规则：

1. 改动前后 `npm test` 必须绿（纯 Node，无网络）。
2. 代码和文档同一 commit。
3. 零 npm 依赖。
4. 只同步 `package.json` 与 `plugins/dsh/.codex-plugin/plugin.json`。本地 marketplace 条目 **没有** version 字段。
5. 第三方出处写进 [NOTICE](NOTICE)。

## 提交前

1. 先搜现有 Issue。
2. 行为变更先开 Issue。
3. 安全漏洞走 [SECURITY.zh-CN.md](SECURITY.zh-CN.md)，不要公开贴。

## 工作流

```bash
git clone https://github.com/cpj-dev/dsh-plugin-codex.git
cd dsh-plugin-codex
npm test
```

没有 install 步骤。

参与即表示同意 [CODE_OF_CONDUCT.zh-CN.md](CODE_OF_CONDUCT.zh-CN.md)。

同步日期：2026-08-17
