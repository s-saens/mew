---
title: "安全运维规范"
description: "涵盖所有者认证、终端与智能体权限、公开查看链接、浏览器访问撤销以及已存储账号数据的安全规范。"
created: 2026-10-22
updated: "2026-12-01"
상위파일: "MOC.md"
---

# 安全运维规范

在向他人提供实例前，请先审阅本文档，以确定应开放哪些功能以及对外暴露和保留哪些数据。运维位置与端口由[访问模型](access-model.md)维护，对外开放前后的检查由[部署运维手册](deployment.md)维护，服务端权限判定、存储与实时撤销由[访问控制契约](../../../.mew/docs/development/access-control.md)维护。

<a id="roles"></a>

## 角色

每个 Mew 安装实例对应一名工作区所有者，在各设备上使用所有者的本地账号登录。终端与智能体以宿主机操作系统用户的权限运行，任何持有所有者会话的人员均可操作所有者的工具。如需为他人提供开发环境，请部署独立的安装实例并使用单独的操作系统用户。

<a id="per-file-permissions"></a>

### 按文件粒度控制权限

工作区文件操作会校验路径并保护服务端账号数据，包括通过别名与符号链接进行的访问。服务器文件浏览器与 Shell 沿用宿主机用户的操作系统权限。既有安装中针对当前活动所有者的文件与功能限制继续生效。详见[访问控制](../../../.mew/docs/development/access-control.md)。

<a id="git-operations-and-external-account-connections"></a>

### Git 操作与外部账号连接

所有者的 GitHub 连接保留其既有账号 ID、加密凭据与作者配置；已停用账号的凭据仍保留在原 ID 下。详见 [Git 连接契约](../../../.mew/docs/development/git-connections.md)。

<a id="guest-boundaries"></a>

## 访客边界

向访客提供[文件或文件夹的只读链接](../guides/collaboration.md#public-file-and-folder-links)。停用链接即可撤销后续读取权限，但访客仍可能保留此前已下载的副本。旧版匿名工作区文件授权不再对直接请求生效。

<a id="mewlink-device-access"></a>

## Mewlink 设备访问

可通过所有者密码或已关联的 Mewlink 身份登录宿主机。仅完成设备注册本身不会授予任何工作区访问权限，其他人也无法通过 Mewlink 地址申请或获取本地账号。详见[所有者身份关联](../configuration/accounts.md#linking-mewlink-to-an-existing-email-account)。

<a id="keeping-browser-logins-and-revoking-access"></a>

### 保持浏览器登录与撤销访问权限

如果已登录用户在中心父页面同意 **在此浏览器保持登录状态 → 记住**，登录状态将被保留并绑定至当前本地账号、认证方式以及宿主机专属的浏览器密钥。该状态在连续 90 天无活动后过期，有效使用期间会自动续期。密码修改、外部连接撤销、账号删除及实时权限校验同样生效。恢复连接不会自动重放先前的保存操作或命令。

中心设备所有者可在控制台中通过 **管理已连接浏览器 → 撤销访问权限** 断开特定密钥对应的全部标签页并阻止重连。该操作不影响其他浏览器或宿主机；**取消注册** 则是面向整台宿主机的独立撤销操作。

遗失仍保持持久登录状态的设备后，该设备仍可能继续使用服务器控制权限。防止浏览器密钥被提取无法抵御同源 XSS、恶意浏览器扩展或操作系统沦陷对该密钥的滥用。清空浏览器数据并生成新密钥的人员，若持有有效密码或已获准的外部账号，仍可重新认证。如果认证凭据本身也已泄露，请立即修改密码并撤销外部连接。

过期或因安全原因被撤销后必须重新认证。系统不保证设备休眠期间连接始终保持活跃，也不保证在所有网络切换场景下都能自动恢复。密钥与令牌的存储及生命周期遵循[浏览器存储契约](../../../.mew/docs/development/browser-storage.md#storage-scope-for-remote-local-account-connections)，设计依据参见[浏览器信任决策](../../../.mew/docs/decisions/0015-trusted-browser-access.md)。

<a id="authentication"></a>

## 身份认证

全新安装通过本地签发的私有初始化链接创建所有者；完成初始化的实例将关闭注册入口。重置密码会撤销此前的密码会话，并要求在下次登录时设置新密码。当所有者账号归属不明确或缺失时，请参阅[升级与恢复](../configuration/accounts.md#upgrading-an-existing-installation)。

<a id="agent-window"></a>

## 智能体窗口

智能体的文件工具与命令以运行服务器的操作系统用户权限执行，能够访问工作区之外的文件，不存在额外的操作系统级隔离；在界面中切换当前查看的项目也不会隔离执行权限。

**默认权限模式为「允许全部」，无需人工批准即可直接执行，且同时适用于智能体窗口与定时任务。** 若来自不可信文档或网页的提示词注入攻击成功，命令可能会在未经中间确认的情况下直接运行。可在窗口中按会话调整权限模式，或修改服务端默认模式。运行时安装同样以服务器操作系统用户权限执行。权限模式与安装配置遵循[智能体运行时](../configuration/agent-runtimes.md)，会话与执行契约遵循[智能体会话](../../../.mew/docs/development/agent-sessions.md)。

<a id="virtual-login-screens-and-localhost-apps"></a>
<a id="provider-sign-in-and-project-app-tabs"></a>

## 提供商登录与项目应用标签页

第三方提供商的登录在用户浏览器中完成。Mew 会将关联的智能体、GitHub 或 MCP 任务限定在对应所有者名下，并校验该操作所需权限。详见[提供商登录任务](../../../.mew/docs/development/login-desktop.md)。

使用项目应用预览需要已登录的工作区以及终端权限。每个会话仅限访问单个宿主机回环 HTTP(S) 源。Mew 会拦截自身端口与保留端口、将预览应用与工作区 Cookie 及 API 隔离，并对 HTTP 与 WebSocket 流量执行访问校验。详见[应用预览契约](../../../.mew/docs/development/app-preview.md)。

<a id="settings-for-external-access"></a>

## 外部访问配置

默认监听地址为本地回环（`127.0.0.1`）。修改监听地址以允许局域网直连时，请先核查暴露范围。对于公网安装，请按[部署运维手册](deployment.md)保持本地回环绑定并使用规定的公网入口。

- 使用 Mewlink、HTTPS 反向代理、隧道或 VPN，切勿将 Mew 端口直接暴露至互联网。
- 启用 HTTPS。代理必须转发原始 `Host` 请求头与 HTTPS 协议标记，并透传 WebSocket 升级请求。
- 妥善保管所有者登录凭据。需要免账号的浏览器只读访问时，分享[公开查看链接](../guides/collaboration.md#public-file-and-folder-links)。
- 切勿对外暴露开发服务器，因为开发服务器会直接提供源码与构建前资源。

当前发行版不支持在容器中运行本应用，切勿基于「容器能够隔离 Shell 访问」的假设将其对外开放。安装与变更应用请遵循[原生服务器部署](../deployment/native.md)，各类连接方式的边界请遵循[访问模型](access-model.md)。

<a id="stored-data"></a>

## 已存储数据

早期安装可能在 `MEW_DATA_DIR` 中留有明文 `chat.json` 文件。移除成员聊天功能时，Mew 会原地保留该文件；由于其中可能包含私密消息，请严格限制该文件及其备份的访问权限。详见[移除成员聊天决策](../../../.mew/docs/decisions/0215-remove-member-chat.md)。

严格限制服务器数据与备份（包括账号、会话、权限规则与对话记录）的访问权限，切勿将其提交至代码仓库。路径与配置项遵循[环境配置](../configuration/environment.md)，备份与恢复范围遵循[原生服务器部署](../deployment/native.md#4-updates-backups-and-failure-checks)。操作系统用户的访问权限必须与文件权限分开限制。

切勿在 Mew 界面或运行时配置中存储提供商 OAuth Bearer 令牌；早期安装遗留的此类密钥会在启动时被清除。服务器也不具备请求任意 URL 以抓取外部链接标题和描述的功能。

最近打开的文档内容可能缓存在浏览器设备上。新版持久化内容缓存采用按账号与根目录隔离的 IndexedDB；仅会迁移旧版 localStorage 缓存中的有效条目，并在迁移成功后删除原始条目。退出登录或切换账号也会使仍在进行中的旧缓存写入失效。已下载数据无法保证事后撤销，因此在共享设备上使用完毕后请及时退出登录。缓存生命周期、清理机制以及与未发送草稿的区别，遵循[文件内容缓存](../../../.mew/docs/development/file-loading.md)与[浏览器存储契约](../../../.mew/docs/development/browser-storage.md)。

<a id="project-file-uploads"></a>

### 项目文件上传

已登录的所有者可向可写的项目位置上传文件，无固定的单文件大小上限。服务器会将传入数据暂存到临时磁盘，并限制每个账号每 15 分钟最多发起 20 次上传（拆分为多次请求的同一次传输计为一次上传）。实际可存储容量受宿主机可用磁盘空间限制。发送[大文件](../guides/editor.md#uploading-large-files)前，工作区会弹出确认提示。

<a id="reporting-vulnerabilities"></a>

## 报告安全漏洞

请通过本仓库的 GitHub Security Advisories 私密报告安全漏洞，切勿提交公开 Issue。报告时请附带复现步骤与 `./mew status` 的输出。
