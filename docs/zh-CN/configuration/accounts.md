---
title: "账户、权限与 Mewlink 身份关联"
description: "设置和恢复安装所有者、管理所有者资料与 Mewlink 登录，以及升级包含已有账户的服务器。"
created: 2026-10-22
updated: "2026-12-01"
상위파일: "MOC.md"
---

# 安装所有者

<a id="first-administrator"></a>
## 首位管理员

全新安装 Mew 后，终端会显示一次性**安全令牌**（60 分钟有效）。打开 `http://localhost:5000`（或直接初始化链接）并输入安全令牌，然后任选以下方式创建所有者账户：

- **登录账号或电子邮箱**与至少 10 个字符的密码
- **使用 Mewlink 登录**（无需本地密码）

创建账户后，可按需启用**两步验证**（本地账户支持 TOTP 验证器应用与一次性恢复代码，Mewlink 账户跳转至 Mewlink 设置）。跳过后也可随时在**我的账户**中配置。除非选择 Mewlink 登录，全新安装不需要 Mewlink 或 GitHub 账户。

若初始化完成前令牌丢失或过期，可运行 `mew token`（源码安装为 `./mew token`，容器为 `docker exec <container> node /app/server/usersCli.js token`，或 `npm run users -- token`）重新生成。请妥善保管令牌，勿对外泄露。详见[初始化与恢复](../../../.mew/docs/development/first-owner-setup.md)。

<a id="my-account-and-account-management"></a>
## 我的账户与账户管理

打开菜单并点击个人资料卡片，可修改显示名称、头像或密码，管理**两步验证**、查看并退出**已登录设备**、管理 Mewlink 登录，或退出登录。修改密码会使其他设备上的既有密码会话失效。如需让访客查阅你的内容，可[公开文件或文件夹链接](../guides/collaboration.md#public-file-and-folder-links)。

<a id="linking-mewlink-to-an-existing-email-account"></a>
### 将 Mewlink 关联到现有邮箱账户

在设备地址页面验证 Mewlink 身份，并在同一连接中使用本地所有者密码登录。如有强制改密提示，请先完成密码修改。随后打开 **我的账户**，确认该身份并完成关联。此后即可使用该身份直接登录。随时可在 **我的账户** 中解除关联。设备注册与本地工作区登录用途相互独立。详见 [Mewlink 认证](../../../.mew/docs/development/remote-access.md#approved-mewlink-account-login)。

<a id="upgrading-an-existing-installation"></a>
## 升级现有安装

仅有一名所有者的安装实例会保留该所有者的登录信息、项目选择、个人便笺、AI 对话与 GitHub 连接。原有的普通成员和管理员将失去工作区访问权限，包括已保存的浏览器会话；其记录仍以原始 ID 保留在存储中。如磁盘上存有群组聊天和私聊记录，也会继续保留。回滚至多账户版本可恢复原有访问模式。所有者此前创建的公开链接将变为只读；非活跃账户创建的链接不再提供内容。

包含多名所有者账户的安装实例需要在本地指定唯一所有者。在选定所有者之前，所有所有者使用密码登录（即使密码正确）都会返回常规的「邮箱或密码无效」错误；具有所有者角色的旧测试账户也计入其中。请在宿主机的源码安装目录中，使用该实例的常规数据目录运行以下命令：

```sh
npm run users -- list
npm run users -- select-owner <existing-owner-id>
```

选择要沿用其工作区和凭据的所有者。指定所有者不会丢失既有密码和账户数据。CLI 保存更改后，运行中的宿主机将重新读取账户目录；刷新登录页并使用原密码重试即可，无需重启服务器或重置密码。如果多次尝试触发了登录频率限制，请等待页面显示的 15 分钟冷却窗口。

如果该所有者关联了多个旧版 Mewlink 身份，密码登录仍可正常使用。运行 `list` 查看关联列表，再使用 `npm run users -- unlink-mewlink <owner-link-id>` 移除多余关联，直至仅剩一个。

<a id="user-management-on-the-host"></a>
## 用户管理（在宿主机上）

- 如需恢复所有者密码，运行 `npm run users -- reset <owner-email>`，在本地使用临时密码登录并按提示设置新密码。
- 如果现有账户目录中不包含所有者，运行 `npm run users -- recover-owner <new-email>` 并指定新邮箱地址。该操作会创建新的所有者账户，同时保留原有账户数据。
- 如果已初始化的目录丢失或为空，请从已知完好的备份恢复以找回原所有者。如需使用新的恢复账户启动，在宿主机上运行 `npm run users -- recover-owner`，命令会输出生成的登录账号与临时密码。损坏的目录需要修复或从备份还原，并保留初始化完成标记。

旧版本安装中针对所有者配置的功能与文件访问限制仍然生效，对已公开的文件夹同样适用。相关存储路径与作用域说明见[访问控制契约](../../../.mew/docs/development/access-control.md#storage-and-paths)。
