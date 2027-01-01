---
title: "服务器环境变量与 CLI 设置"
description: "说明宿主机配置文件优先级、环境变量、可选负载性能分析、搜索并行读取试验、可选历史解析与本地共享 MCP 中继选择、数据目录位置、规范与旧版 Mewlink 源站、OAuth 及预构建 CLI 选项。模块初始化契约由开发文档维护。"
updated: "2027-01-01"
상위파일: "MOC.md"
---

# 服务器环境变量与 CLI 设置

作为宿主机运维人员修改配置文件与启动选项时，请阅读本文档。其他设置请分别参阅[安装与启动](../guides/getting-started.md)、[外观、通知与快捷键](appearance.md)以及[账户与权限管理](accounts.md)。

<a id="server-settings"></a>
## 服务器设置

在 Linux 和 macOS 上，服务器配置文件位于 `~/.config/mew/config.env`（遵循 `XDG_CONFIG_HOME`）；在原生 Windows 上位于 `%LOCALAPPDATA%\mew\config\config.env`。源码安装随后还会读取仓库根目录的 `.env`。由于 `server/config.ts` 通过 `process.loadEnvFile()` 加载这些文件，既有值的生效优先级顺序为：**显式进程环境变量 → config.env → 仓库 .env**。`.env` 仅补充此前未设置的项，不会覆盖已有值。

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| `MEW_DESKTOP_ICE_SERVERS` | 内置 STUN 服务器 | 用于浏览器直连视频地址发现的 STUN JSON 数组。设为 `[]` 可禁用外部查询。 |
| `MEW_DESKTOP_AUTO_NAT` | `1` | 为浏览器直连视频启用临时自动 NAT 映射；设为 `0` 可禁用。 |
| `MEW_WORKSPACE` | 应用目录的上一级目录 | 存放项目的目录，可独立于应用安装路径单独指定。 |
| `MEW_GITHUB_CLIENT_ID` | 内置 Mew OAuth 应用 | 可选配置，用于替换为自有 GitHub OAuth 应用的 Client ID。未设置、为空或仅含空白字符时使用默认应用。 |
| `MEW_DATA_DIR` | Linux / macOS：`~/.local/share/mew`（遵循 `XDG_DATA_HOME`）；Windows：`%LOCALAPPDATA%\mew\data`。若存在旧版安装的 `<应用目录>/.data`，则优先使用 | 存放账户、会话、功能/文件权限与图标数据。 |
| `MEW_SEARCH_PARALLEL_READS` | 关闭 | 设为 `1` 可在流式内容搜索回退至全量扫描时尝试启用[有界预读](../../../.mew/docs/features/projects-files-search/filename-content-search-and-replacement.md#bounded-read-trials)；设为 `0` 则串行读取。 |
| `MEW_SEARCH_PARALLEL_INDEX` | 关闭 | 设为 `1` 可最多并发准备 4 条搜索索引条目；设为 `0` 则串行准备。SQLite 写入端始终保持顺序执行。 |
| `MEW_SHARED_MCP_RUST` | 自动 | 在具备最新桥接包和兼容二进制文件的 Linux x64 环境下，新建本地共享 MCP 绑定优先使用 [Rust 中继](../../../.mew/docs/development/shared-mcp.md#local-rust-relay-trial)。设为 `0` 强制使用 Node；设为 `1` 可在其他 Linux 配置下请求使用 Rust。已有绑定与远程连接保持当前传输方式不变。 |
| `MEW_HISTORY_INDEX` | `node` | 在 Linux 上设为 `rust`，可对发生变更的 Codex 与 Claude 历史记录文件尝试使用[可选 JSONL 解析器](../../../.mew/docs/development/agent-sessions.md#history-search)。 |
| `MEW_WORKLOAD_PROFILE` | 关闭 | 在进程启动时设为 `1`，用于输出[搜索](../../../.mew/docs/features/projects-files-search/filename-content-search-and-replacement.md#performance-instrumentation)与[历史记录](../../../.mew/docs/development/agent-sessions.md#history-search)的计数与耗时统计。若累计数发生变化，进程会每分钟及正常退出时向 stdout 输出累计的 `mew.workload` JSON。这些记录不包含任何路径、账户、查询词、提示词或文件内容。 |
| `MEW_AGENT_MEMORY_SCOPE` | `auto` | 通过已安装的 systemd slice 对 ACP 和 CLI 任务施加内存限制。设为 `required` 时，若未安装则拒绝执行；设为 `off` 时仅禁用操作系统级限制。详见[安装与内存保护](../operations/agent-memory.md)。 |
| `MEW_REMOTE_ORIGIN` | `https://link.mew.run` | 新建远程注册使用的中心 HTTPS 源站。完成注册后将使用已保存的源站。既有的 `mew.run` 与 `mew.saens.kr` 注册通过中心服务对旧版允许源站的支持继续有效。如需切换至其他服务，请先取消注册再重新注册。详见中心服务运维文档（私有 `mew-link/docs/operations/remote-central.md`）。 |
| `MEW_TEAM_PORT` | 5000 | 服务器监听端口。 |
| `MEW_PREVIEW_ORIGIN` | 未设置 | [每个应用端口的独立地址](../guides/browser.md#give-each-app-its-own-address)，格式如 `https://p{port}.example.com`。需要将通配符 DNS 指向 Mew。未设置时，应用在隔离框架中打开。 |
| `MEW_BIND` | `127.0.0.1` | 服务器绑定的监听地址。公开发布默认仅绑定回环地址；仅在确需局域网直连时才指定对外地址。服务器部署应保持监听 `127.0.0.1` 并前置 HTTPS 代理或隧道。 |
| `MEW_COLLAB_RUST` | 未设置（= JS Yjs） | 设为 `1` 时使用 Rust（yrs）维护协作房间状态——需先运行 `npm run build:native`（详见[协作房间](../../../.mew/docs/development/collaboration.md)）。 |
| `DATABASE_URL` | 未设置 | `/db` 功能使用的 Postgres 连接地址。未设置或不可达时，仅 `/db` API 返回 503。 |

以上变量均为可选项——即使全部不设置，应用也能正常启动。运行 `./mew status` 可查看当前各项配置的实际来源。

中心 Mewlink 是独立于本地实例 A 的 Cloudflare Worker，使用其自身的变量、密钥与 OAuth 凭据，不与本地 GitHub Device Flow 设置共享。完整中心配置请参阅中心服务运维文档（私有 `mew-link/docs/operations/remote-central.md`）。

<a id="github-oauth-connection"></a>
## GitHub OAuth 连接

Mew 代码中内置了公开的 Client ID，因此默认安装无需自行注册 OAuth 应用或配置环境变量。每位用户通过 GitHub 登录授权自己的账户，令牌按账户保存在安装服务器上，不会共享应用所有者的账户权限。

如需使用自有应用，请在 GitHub Settings → Developer settings → OAuth Apps 中注册应用，并勾选 **Enable Device Flow**。尽管当前设备码流程不使用回调地址，仍需在注册页面的 URL 字段填写实际服务地址。在仓库外的服务器配置文件中设置 `MEW_GITHUB_CLIENT_ID=<已签发的_ID>`，重启服务器后即可替换内置应用。配置值会自动去除首尾空白；未设置、为空或仅含空白字符时继续使用内置应用。此流程不使用 Client secret。默认实现位于 `server/git-providers.ts`。

该应用请求 `repo read:user` 权限范围。企业或组织仓库可能需要单独的应用审批和 SSO 授权。令牌过期或授权被撤销时需重新登录，不会改用宿主机的既有操作系统登录态。内置默认应用同样受 GitHub 单应用认证频率限制约束。用户需自行确认实际应用审批状态及 Device Flow 是否已启用。

使用方法请参阅 [GitHub 登录](../guides/projects.md#github-login)；密钥与密文备份及存储边界请参阅 [Git 连接契约](../../../.mew/docs/development/git-connections.md)。

<a id="prebuilt-cli-settings"></a>
## 预构建 CLI 设置

[CLI 分发契约](../../../.mew/docs/development/cli-distribution.md)会复用现有 `config.env` 文件与显式环境变量中的数据路径。`--data-dir`、`--port` 等显式命令行选项优先级最高，工作区默认为当前目录或通过 `--workspace` 指定。如需指向既有源码克隆仓库内部的 `.data/`，可通过 `--data-dir` 显式指定。启动器内部会设置 `MEW_DISTRIBUTION=release`，从而禁用源码更新、构建、重启以及内置 tmux 的单独更新。在首次公开发布之前，npm 命令尚不作为公开安装途径。
