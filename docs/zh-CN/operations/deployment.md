---
title: "Mew 部署运维手册"
created: 2026-09-04
updated: 2026-10-30
description: "定义 Mew 运维人员在应用变更前后需核查的原生安装、操作系统用户、Mewlink/HTTPS 入口、备份、权限与工作区搜索排除项，并涵盖 Tailscale 代理目标排查、macOS 故障排查与重试限制。"
---

[ADR 0111](../../../.mew/docs/history/decisions/0111-mew-native-deployment-and-supervisor.md) 与 [ADR 0231](../../../.mew/docs/decisions/0231-unified-release-and-self-update-architecture.md) 定义了受支持的原生与容器部署边界。随代码在同一提交中同步更新的[原生服务器部署](../deployment/native.md)与[容器部署](../deployment/container.md)是实际安装、systemd 与 Compose 命令的权威参考。本文档仅保留 Mew 运维人员需要反复核查的要点。移动源码目录时，请遵循[仓库迁移流程](project-location.md)。

<a id="before-public-exposure"></a>

## 对外开放前检查

- 确认采用了受支持的[原生](../deployment/native.md)或[容器](../deployment/container.md)部署方式（`compose.yaml` 搭配 `ghcr.io/s-saens/mew` 与分离式 Postgres）。在原生开发环境中，`npm run db:up` 仅启动 `compose.yaml` 中的 `postgres` 服务。
- 使用专用的非管理员操作系统用户运行 Mew（或在容器中使用非 root 的 `mew` 用户 / 显式指定的宿主机 UID:GID）。`MEW_WORKSPACE` 仅包含允许该用户访问的项目，不得包含整个主目录、生产密钥或其他服务的数据。
- 确认宿主机仅绑定本地回环地址（原生部署设置 `MEW_BIND=127.0.0.1`，容器部署使用 `127.0.0.1:5000:5000` 宿主机端口映射），切勿在外部防火墙中开放 Mew 端口。统一通过 Mewlink 或 HTTPS 代理/隧道作为公网入口。Mewlink 的验证与适用范围遵循[设备注册与直连](../../../.mew/docs/development/remote-access.md)。
- 确认反向代理保留并转发原始 `Host` 与 `X-Forwarded-Proto: https`，并透传所有 WebSocket 升级请求。仅在独立主机名的根路径 `/` 提供 Mew 服务。
- 通过安全渠道交付首个所有者账号的临时密码，并确认在首次登录时已完成修改。尽量减少管理员与所有者账号数量；对于简单的只读共享，使用访客路径规则而非成员账号。
- 确认 `config.env`、`MEW_DATA_DIR`、工作区以及启用 `/db` 时的 Postgres 均具备可恢复的备份。

<a id="before-and-after-applying-changes"></a>

## 应用变更前后检查

- 记录当前提交哈希、运行状态与备份完成时间，且仅在工作树干净时执行快进（fast-forward）更新。
- 对于使用 `./mew start` 的个人安装，顶栏中的 **更新 Mew** 会比对与 `origin/main` 的领先/落后状态，并在隐藏的 tmux 会话中执行相同的 CLI 更新流程。更新成功后，新服务器开始响应时页面会自动刷新。若存在分支分叉或工作树冲突，操作会按 `--ff-only` 规则失败，不会自动执行合并、暂存（stash）或重置（reset）。
- 安装新依赖后，先完成测试与构建，再通过进程管理器执行一次重启。仅使用单一进程管理器；切换至 systemd 前，请先停止个人 `./mew` 后台进程。
- 在公网域名上检查登录、密码修改、自动保存与协作 WebSocket。仅使用受限测试账号验证管理员/所有者终端功能。
- 遵循[搜索策略](search-discovery.md)，核查宿主机 HTML 与文件的 `noindex` 标记以及纯文本 robots 响应。公开产品介绍页的索引情况需在对应站点单独检查。
- 发生故障时，先查看进程管理器日志。可将应用克隆目录回退至已知正常的提交、重新构建并重启，但切勿通过删除或重置工作区或 `MEW_DATA_DIR` 来回滚。

<a id="diagnosing-tailscale-access-failures"></a>

## 排查 Tailscale 访问故障

将 `tailscale serve status` 的输出与实际的 Mew 监听端口（Linux 上执行 `ss -ltnp`）及[服务器配置](../configuration/environment.md)中的端口进行比对。当 Tailscale Serve 仍转发至旧端口时，即使本地回环上的服务器运行正常，通过 Tailscale 依然无法访问。

1. 请求 `http://127.0.0.1:5000/api/auth/me`（将 `5000` 替换为实际 Mew 端口）。即使尚未登录，也应返回 JSON 响应。
2. 如果本地响应正常但 HTTPS 代理目标有误，仅使用 `tailscale serve --bg --https=443 http://127.0.0.1:5000` 更新该监听项。请保留无关的 Serve 监听配置，不要执行 `tailscale serve reset`。
3. 通过输出的 HTTPS 地址请求 `/` 与 `/api/auth/me`，再从另一台 tailnet 设备检查浏览器登录与 WebSocket 连接。仅在宿主机本机发起请求，无法验证其他设备的 Tailscale 连通性或访问策略。

保持 Mew 仅绑定本地回环。若明确需要 tailnet 内部私有的 `http://<tailscale-ip>:5000` 入口，可使用 `tailscale serve --bg --tcp=5000 tcp://127.0.0.1:5000` 添加 TCP 转发。对于依赖安全上下文（Secure Context）的浏览器功能，优先使用 HTTPS 地址。调整代理配置无需重启 Mew。安装与 HTTPS 前置条件请参阅 [Tailscale 配置指南](../guides/getting-started.md#2-tailscale)。

<a id="diagnosing-macos-agent-and-terminal-failures"></a>

## 排查 macOS 智能体与终端故障

- 先对比同一 CLI 与 tmux 在普通终端中是否能够正常运行。如果仅网页终端显示空白，请在服务器日志中排查 `[mew:tmux]` 与 `posix_spawnp failed`，并按[运行与更新](../guides/getting-started.md#running-and-updating)修正并验证 PTY 辅助文件的权限。
- 排查 ACP 报错 `Falling back from WebSockets to HTTPS` 与 `Connection refused` 时，应区分模型提供商连接与浏览器→Mew 连接。由于 Mew 通过 stdio 与 ACP 适配器通信，切勿仅凭此类日志断定公网代理存在 WebSocket 升级故障。
- 在本地检查启动 Mew 的环境变量以及 CLI 配置文件中是否残留 HTTP(S)/ALL_PROXY 设置。对于 Codex，还需检查 `CODEX_HOME`（默认 `~/.codex`）下的 `.env` 文件。切勿将代理地址或凭据复制到文档或共享日志中。应将配置与实际监听端口逐一核对，不要一刀切地删除包括必需代理在内的所有代理配置。

<a id="container-boundaries"></a>

## 容器边界

容器化应用部署遵循 [ADR 0231](../../../.mew/docs/decisions/0231-unified-release-and-self-update-architecture.md) 与[容器部署](../deployment/container.md)：在 `compose.yaml` 中将 PostgreSQL 分离运行，以非 root 用户运行 Mew，显式持久化 `/data` 与 `/workspace`，并将宿主机端口绑定至 `127.0.0.1`，置于 Mewlink、Tailscale 或 TLS 反向代理之后。切勿将 PostgreSQL 内嵌进 Mew 容器镜像，也不要将 `/` 或无关的宿主机密钥挂载至 `/workspace`。
