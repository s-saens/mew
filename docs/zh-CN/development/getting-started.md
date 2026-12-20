---
title: "开发环境配置"
description: "涵盖贡献者前置条件、托管浏览器准备、开发命令、验证流程，以及贡献条件和仓库专属智能体执行规则的入口链接。"
updated: "2026-12-08"
---

# 开发环境配置

请先按[安装指南](../guides/getting-started.md)安装前置条件，然后在仓库根目录运行以下命令：

```bash
npm ci
npm run browsers:install  # Prepare Chromium for UI tests
npm run dev     # Private development UI, port 4999
npx tsc -b      # Type checks without an application bundle
npm test        # Caps Node test concurrency at 3 (override with MEW_TEST_CONCURRENCY)
npm run lint
npm run check:docs
```

运行隔离 UI 测试需要 Chromium。可使用 `npm run browsers:check` 进行只读就绪检查。详见[浏览器测试前置条件](../../../.mew/docs/development/browser-dependencies.md)。

服务器直接提供 `dist/` 目录中的产物。执行应用构建会直接更改运行中实例所提供的文件，请根据自身环境按需执行构建与服务器变更。

提交变更前请先阅读[贡献要求](contributing.md)。实现契约与仓库专属的智能体执行规则维护在[项目开发规则](../../../.mew/docs/development/getting-started.md)中，项目文档请从[智能体文档入口](../../../.mew/docs/AGENT.md)开始查阅。
