---
title: "Mew 访问模型——安装位置、端口与操作系统执行边界"
created: 2026-07-27
updated: 2026-10-22
description: "说明独立 Mew 安装的项目位置、端口、操作系统执行权限与访问边界；角色、共享与数据保留规范关联至安全运维规范，实际授权判定关联至访问控制契约。"
---

# 访问模型

[安全运维规范](security.md)是角色、文件权限、访客共享与身份认证的权威文档。本文档说明服务器运维中的目录位置、端口与操作系统权限边界。运行步骤请遵循[安装指南](../guides/getting-started.md)，公网安装检查请遵循[部署运维手册](deployment.md)。

<a id="source-and-working-directories"></a>

## 源码与工作目录

当前开发环境的源码位于 `~/dev/mew`，独立于 Liiiiv 工作区。文档、规范与决策记录同样归属于 Mew 仓库本身。其他安装环境可使用任意源码目录。

服务器的默认工作目录由 `MEW_WORKSPACE` 指定，各账号的活动项目通过请求上下文进行隔离。移动源码目录时，请按[仓库迁移流程](project-location.md)同步更新已打开项目与已保存路径。详细的执行与存储契约由[架构文档](../../../.mew/docs/development/architecture.md)维护。

<a id="ports"></a>

## 端口

| 端口 | 用途 | 访问范围 |
| --- | --- | --- |
| 4999 | Vite 开发界面与 HMR | 仅限私有开发网络或本地回环访问 |
| 默认 5000 | Mew 服务器 | 遵循已配置的绑定地址、HTTPS 与 Mewlink 连接策略 |

开发服务器直接提供源码与构建前资源，切勿将其作为公网入口。当前的[登录虚拟画面](../../../.mew/docs/development/login-desktop.md)传输视频流与输入事件，不使用 CDP 或 DOM 中继；当时采用的 CDP 方案保留在[历史实验记录](../../../.mew/docs/history/browser-dom-oauth.md)中。

<a id="os-permission-boundary"></a>

## 操作系统权限边界

终端与智能体均以运行服务器的操作系统用户权限执行。仓库分离与项目切换不会隔离操作系统级的文件访问。拥有 Shell 访问权限的用户同样可以访问该操作系统用户可见的其他目录与密钥，因此面向公网的安装必须使用专用非管理员用户，且仅开放必要的目录。

文件 API 的路径和角色校验与 Shell 权限属于彼此独立的边界。各角色的当前访问范围遵循[安全运维规范](security.md)与[访问控制契约](../../../.mew/docs/development/access-control.md)。切勿将公司级项目、账号或服务清单设为 Mew 运维的必选依赖。

<a id="previous-operational-basis"></a>

## 既有运维背景

Liiiiv 环境中曾记录的 tailnet、已签发账号与工作区开放范围保留在[历史访问模型](../../../.mew/docs/history/liiiiv-access-model.md)中。当时的运维状态不代表当前安装的实际状态或权限策略。
