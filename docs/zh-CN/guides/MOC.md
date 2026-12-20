---
title: "用户指南"
created: "2026-09-11"
updated: "2026-12-20"
description: "汇总安装后涉及文档、文件、Git、智能体、协作与宿主机浏览器的使用指南，并说明界面、语言与技能等进阶设置。"
상위파일: "../README.md"
---

# 用户指南

[English](../../guides/MOC.md) · [한국어](../../ko/guides/MOC.md) · [日本語](../../ja/guides/MOC.md) · **简体中文**

按需选择任务并打开对应指南。

<a id="getting-started"></a>

## 快速入门

- [为什么选择 Mew？](../why-mew.md)
- [Mew 简介与界面导览](overview.md)
- [安装指南](getting-started.md)
- [打开第一个项目与文档](first-steps.md)

Mew 支持 Linux、macOS、Windows（WSL 2 或原生 x64）、Android Termux 以及 Docker / Podman。

<a id="documents-and-projects"></a>

## 文档与项目

| 任务 | 指南 |
| --- | --- |
| 打开文件夹、切换项目、浏览文件、使用 Git 与管理任务 | [项目与文件](projects.md) |
| 编辑并自动保存 Markdown、代码、表格、附件与 PDF | [编辑器](editor.md) |
| 关联 Documents、配置默认指令并引导智能体 | [项目设置](project-setup.md) |
| 协同编辑、评论、提及与访客分享 | [协作与分享](collaboration.md) |
| 搜索与替换文件名和文件内容 | [搜索](../configuration/search.md) |

<a id="execution-and-automation"></a>

## 执行与自动化

- [终端、AI 智能体、对话与标签页](terminal-agents.md)
- [命令按钮、定时任务与系统资源](commands.md)
- [Postgres 数据表、文档数据库与只读引用](database.md)

<a id="remote-access-and-previews"></a>

## 远程访问与预览

| 任务 | 指南 |
| --- | --- |
| 在手机或其他电脑的浏览器中打开 Mew | [Mewlink、Tailscale 与 Cloudflare Tunnel](getting-started.md#remote-access) |
| 打开项目应用或第三方登录页面 | [项目应用标签页](browser.md) |

<a id="settings-and-troubleshooting"></a>

## 设置与故障排查

| 需求 | 指南 |
| --- | --- |
| 更改主题、字体、Dock、快捷键、通知与账户 | [配置](../configuration/MOC.md) |
| 安装与认证 AI 运行时并选择模型 | [智能体运行时](../configuration/agent-runtimes.md) |
| 管理内置文档技能、自定义技能与 MCP | [技能与 MCP](../configuration/agent-harness.md) |
| 修改 Documents 关联、默认智能体指令与回复语言 | [项目设置](project-setup.md) |
| 排查连接、登录、编辑与 WSL 问题 | [故障排查](troubleshooting.md) |
| 分享前核查权限与安全事项 | [安全说明](../operations/security.md) |
