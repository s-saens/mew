---
title: "运维与恢复"
created: "2026-09-11"
updated: "2026-10-29"
description: "汇集共享前的安全要求、服务器部署检查、安装位置与访问边界以及智能体内存恢复指南，并将已被取代的 DOM 浏览器实验明确区分为历史验证记录。"
상위파일: "../README.md"
---
# 运维与恢复

实际运维中反复使用的检查清单与故障恢复指南。

| 所需任务 | 文档 |
| --- | --- |
| 对外开放、更新与部署前后的检查事项 | [部署运维手册](deployment.md) |
| 核查账号共享、角色、访客、设备撤销与数据保留策略 | [安全运维规范](security.md) |
| 核查安装位置、端口与操作系统执行边界 | [访问模型](access-model.md) |
| 配置智能体内存限制、排查问题并恢复任务 | [内存保护与恢复](agent-memory.md) |
| 排查 Windows 连接异常与 WSLg 崩溃 | [用户故障排查](../guides/troubleshooting.md) |

产品角色与权限规范由[安全运维规范](security.md)维护，配置项取值由[环境设置](../configuration/environment.md)维护，安装流程由[部署](../deployment/_deployment.md)维护。

<a id="historical-verification-evidence"></a>

## 历史验证记录

[DOM 浏览器 Google OAuth 实验](../../../.mew/docs/history/browser-dom-oauth.md)记录了截至 2026 年 9 月 11 日的执行方式与验证条件。当前登录机制请遵循[登录虚拟桌面](../../../.mew/docs/development/login-desktop.md)。
