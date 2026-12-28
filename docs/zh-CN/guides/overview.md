---
title: "Mew 界面导览"
description: "通过英文示例界面展示当前 Mew 工作区：默认桌面工作区、包含独立智能体的八项目看板、文档与代码分屏、Git 审阅以及移动端文档与对话，并说明截图环境与示例数据边界。"
created: "2026-10-14"
updated: "2026-12-28"
상위파일: "MOC.md"
---

# Mew 界面导览

Mew 将你的文件、文档、代码、AI 智能体与 Git 汇聚在同一个浏览器工作区中。你可以从单个项目起步，在桌面端同时平铺多个项目，或在手机上继续工作。以下截图基于虚构项目与英文示例内容。

[安装 Mew](getting-started.md) · [打开第一个项目](first-steps.md) · [用户指南](MOC.md)

<a id="start-with-one-project"></a>

## 从单个项目开始

![Aurora 主题下的 Mew 桌面工作区：展示 Atlas Web 的项目文件、渲染后的项目文档与智能体对话](../../assets/screenshots/desktop.png)

默认桌面布局将项目导航、编辑器与常用工具保持在触手可及的位置。在左侧选择文件，在中央区域编辑，并从 Dock 打开智能体或其他工具。图中展示的是 Atlas Web 的项目笔记与智能体对话同屏协作的画面。

Markdown 默认在 **Hotview** 中打开，你可以直接编辑实时渲染的标题、清单、表格与代码块；切换到 **Plain** 则可编辑纯文本源码。文件会自动保存，记录 Git 提交则是独立操作。[文档编辑](editor.md) · [项目与文件](projects.md)。

<a id="follow-multiple-projects-at-once"></a>

## 同时跟进多个项目

![多项目模式下的 Mew：并排展示 Atlas Web、Orbit API、Studio UI、Beacon Docs、Pulse Analytics、Horizon Mobile、Nimbus Infra 与 Meadow Notes 八个独立智能体面板](../../assets/screenshots/multi-project.png)

当多个项目需要同时推进时，可切换至 **布局 → 多项目模式**。上图看板展示了八个项目，分别对应 Web 应用、API、设计系统、文档站、数据分析服务、移动应用、基础设施与个人笔记，每个项目都有各自的智能体对话。

每个项目面板都拥有独立的 Dock 与工具。点击 **添加项目面板** 新增面板，拖动六点手柄调整位置，拖动边界即可调整大小。需要专注单个任务时，切回单项目模式即可获得更大空间。[桌面工作区模式](projects.md#desktop-workspace-modes) · [智能体对话](terminal-agents.md)。

<a id="multi-agent-orchestration"></a>

## 多智能体编排

![三个项目共 11 个智能体会话，Orbit API 的索引迁移正在等待批准](../../assets/screenshots/orchestration.png)

打开**智能体**面板，点击项目下的 **+**，为每项任务创建一个会话。图中，一个智能体在测试移动端布局，另一个在检查文档链接。打开 **Index migration** 会话，即可在修改预发布环境的数据库之前查看审批请求。

<a id="keep-documents-beside-code"></a>

## 将文档与代码并排对照

![Aurora 主题下的 Mew：左侧为文件浏览器，右侧将 Atlas Web 的项目文档与 TypeScript 源码分屏并排打开](../../assets/screenshots/split.png)

将文档标签页拖到编辑区边缘即可分屏，把需求说明、检查清单或设计笔记放在对应代码旁边，并按需调整窗格比例。文档与源码位于同一个项目文件夹中。[编辑区窗格与分屏视图](editor.md#editor-panes-document-tabs--split-view)。

<a id="review-changes-before-committing"></a>

## 提交前审阅变更

![Atlas Web 文档旁打开的 Mew Git 面板，列出四个已变更文件](../../assets/screenshots/git.png)

从 Dock 打开 **Git** 面板，即可查看变更文件与提交历史。点击已变更文件可查看差异、核对智能体的修改，并勾选需要纳入提交的文件；切换到 **提交历史** 则可回看历史提交记录。[Git 审阅与选择性提交](projects.md#git-operations-panel)。

<a id="continue-from-your-phone"></a>

## 在手机上继续工作

<br/>

<img src="../../assets/screenshots/mobile.png" alt="Mew 移动端布局中的 Atlas Web 发布计划及底部 Dock" width="360">

<br/>

<img src="../../assets/screenshots/mobile-agent.png" alt="Mew 移动端布局中的 Atlas Web 智能体对话，包含英文示例回复与消息输入框" width="360">

<br/>

在窄屏设备上同样可以阅读和编辑同一批文件。界面一次只显示一个全宽面板，通过底部 Dock 在编辑器、文件、智能体与其他工具之间切换。

切换到 **智能体** 即可在手机上回看对话并发送后续指令。要从其他设备连接你的宿主机，请通过 **菜单 → Mewlink → 注册设备** 完成绑定，并访问生成的设备地址。使用期间宿主机需保持唤醒、联网并运行 Mew。[远程访问](getting-started.md#remote-access) · [移动端操作](editor.md#mobile-and-fullscreen)。

<a id="make-the-workspace-yours"></a>

## 按习惯定制工作区

安装并认证智能体运行时后，即可在 **智能体** 面板中选择运行时并发起对话。打开 **管理技能 → Mew** 可查看内置的文档技能与提交技能。[运行时设置](../configuration/agent-runtimes.md) · [技能与 MCP](../configuration/agent-harness.md) · [智能体指令](project-setup.md)。

上述截图采用默认主题 **Aurora**，且关闭了 **Mewpet**。打开 **设置** 即可调整字体、主题与 Dock 控件，或启用 Mewpet。[外观设置](../configuration/appearance.md) · [Mewpet](../../../.mew/docs/features/appearance-accounts-operations/mewpet-assistant-conversations-and-controls.md)。

<a id="explore-other-workflows"></a>

## 探索更多工作流

| 任务 | 指南 |
| --- | --- |
| 协同编辑文档、评论与访客分享 | [协作与分享](collaboration.md) |
| 阅读与批注 PDF | [PDF 批注](editor.md#reading-and-annotating-pdfs) |
| 在新标签页中打开正在运行的项目 | [项目应用标签页](browser.md) |
| 在文档中插入数据库表格 | [Postgres 数据表](database.md)（需单独配置数据库连接） |
| 运行项目命令与定时任务 | [命令与定时任务](commands.md) |

<a id="get-started"></a>

## 开始使用

1. [按操作系统安装 Mew](getting-started.md)，全新安装后创建管理员账户。
2. [打开第一个项目与文档](first-steps.md)。
3. 在[用户指南](MOC.md)中查找日常功能操作，在[项目知识库](../../../.mew/docs/AGENT.md)中查阅实现细节。

<a id="capture-details"></a>

## 截图说明

以上截图拍摄于 **2026-12-28**，使用 Playwright Chromium 在隔离的浏览器上下文中生成。Mew 演示环境在离线状态下运行，采用内存中的示例项目、文件、Git 历史、智能体回复与会话数据。界面中所有可见示例内容均为英文。对话内容仅用于展示界面效果，未发起实时模型请求，也未执行操作系统命令。截图中不包含任何私人账户、文件、对话或密钥。

| 界面 | 浏览器视口 | 设备像素比 |
| --- | --- | --- |
| 默认桌面、分屏编辑器、Git | 1728 × 1080 | 1.5 |
| 八项目看板 | 2560 × 1440 | 1.5 |
| 多智能体编排 | 1440 × 680 | 2 |
| 移动端文档与智能体 | 430 × 932 | 2 |

移动端截图通过浏览器模拟生成，并非实体手机拍摄。这些图片用于记录示例布局，不代表服务商实际执行表现、远程连通性或实体设备兼容性。实际界面布局可能因屏幕尺寸、个人设置与版本而有所差异。
