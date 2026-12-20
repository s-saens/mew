# 为什么选择 Mew？

[English](../why-mew.md) · [한국어](../ko/why-mew.md) · [日本語](../ja/why-mew.md) · **简体中文**

假设你在通勤列车上发现了一个 bug。你在手机上打开家中电脑的 Mew 工作区，把复现用例写进 Markdown 清单，再让智能体编写一个可复现失败的测试用例。等你回到办公桌前，打开同一段对话即可直接查看代码差异。

这就是 **My Easy Workspace** 的设计初衷。项目保留在一台由你掌控的机器上，任何能够访问它的浏览器都能成为你的工作环境。

<a id="your-notes-are-part-of-the-project"></a>

## 笔记与代码同处一地

发布清单可以直接保存在它所描述的代码仓库中。在 Hotview 中，你可以直接编辑渲染后的 Markdown、勾选待办任务、点击跳转关联笔记并更新表格；切换到 Plain 则可查看源码。两种视图编辑的是同一个文件，因此你也可以用其他编辑器打开。

某个步骤需要改动时，在旁边输入 `/ai` 并按空格，例如提问：「对照安装脚本检查这条命令，并修正示例。」Mew 会自动保存当前编辑内容，并将文件路径与光标位置传给智能体；Hotview 还会附带光标附近的上下文文本。在拥有写入权限时，智能体可直接修改你正在打开的文件，随后你可以在提交前审阅差异。

[在光标处提问](guides/editor.md#ask-at-the-cursor) · [在 Git 中审阅变更](guides/projects.md#git-operations-panel)

<a id="one-setup-serves-all-your-devices"></a>

## 一次配置，多端通用

文件树、编辑器、终端、Git 工具与智能体面板均内置于 Mew 中。只需在宿主机上配置一次智能体运行时，即可在其他设备上通过浏览器打开工作区，无需同步第二份代码副本，也无需重新组装编辑器插件。

即便是 Android 手机，也可以通过 Termux **托管** Mew。若偏好电脑环境，可使用 Linux、macOS、Windows 或 WSL 2。进行远程工作时，宿主机需要保持唤醒并联网。

[Mewlink](../../README.zh-CN.md#open-it-from-another-device) 可帮助浏览器直连宿主机，无需购买域名或配置端口转发。只需在 Mewlink 上注册宿主机，再使用本地 Mew 账户登录工作区即可。如果所在网络拦截直连，请参阅[远程访问方案](guides/getting-started.md#remote-access)，包括 Tailscale 与 Cloudflare Tunnel。

<a id="closing-the-browser-leaves-the-agent-at-work"></a>

## 关闭浏览器后，智能体继续运行

智能体会话运行在宿主机上。当智能体在另一台服务器上执行任务时，你可以合上笔记本电脑，稍后通过手机查看进度。

离开期间，Mew 还能自动应对两种常见中断情况。

- **用量限制。** 当可识别的限制信息包含重置时间时，Mew 会安排在重置时间 1 分钟后自动续跑，并排在队列剩余任务之前；若未返回重置时间，队列将暂停等待你处理。[队列调度规则](../../.mew/docs/decisions/0265-scheduled-queue-slots-and-usage-limit-continuation.md)
- **内存不足。** 在受支持的宿主机上，Mew 会在内存吃紧时暂停队列；内存恢复后优先恢复被中断的 AI 任务，Shell 命令则留待你手动重新运行。[内存保护与系统要求](operations/agent-memory.md)

<a id="see-both-sides-of-a-change"></a>

## 同屏对照关联变更

修改一个 API 通常还需要同步更新客户端和文档。在[多项目模式](guides/projects.md#desktop-workspace-modes)下，你可以让这三个仓库同时显示在屏幕上。既可以为每个面板分配各自的智能体，也可以把 API 差异、客户端测试与迁移指南并排打开。每个项目都保持独立的工作目录与对话记录。

目前各项目间的协作由你统筹安排，跨智能体的自动编排正在规划中。

<a id="how-the-editor-handles-long-documents"></a>

## 编辑器如何应对长文档

Hotview 会缓存 Markdown 块，并仅在页面可见区域附近渲染详细内容，从而避免每次按键都重建整篇文档的所有段落。

在一项[已记录的编辑器基准测试](../../.mew/docs/research/hotview-pretext-performance.md)中，包含 5,000 个段落的合成 Markdown 文件（1.13 MB）在 Hotview 中打开耗时约 1 秒；每次按键的 JavaScript 执行时间在 Hotview 中平均为 38 ms，在 Plain 中平均为 6.2 ms。该结果来自 Linux 下 Chromium 的单次运行，且网络请求与自动保存均已模拟；单次按键数据仅统计脚本耗时。

<a id="try-it-with-a-project-you-know"></a>

## 用你熟悉的项目试一试

[安装 Mew](../../README.zh-CN.md#get-started)，打开一个熟悉的仓库，让智能体对照代码核查 README 中的某一段说明。你可以在同一个窗口里同时看到文档、对话以及由此产生的变更。

Mew 采用[源码可用（source-available）](../../README.zh-CN.md#license)许可协议。允许个人使用与企业内部使用；转售或提供付费托管服务需另行取得商业许可。
