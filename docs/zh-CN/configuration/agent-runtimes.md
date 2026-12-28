---
title: "智能体运行时设置"
description: "指导用户完成全部九种 AI 智能体的运行时安装、行内警告与错误排查、更新前进程检查、更新终端、提供方登录、执行设置与卸载。说明 Mew 可移除哪些安装文件以及如何重新关联保留的可执行文件。"
updated: "2026-12-12"
상위파일:
  - "../../../.mew/docs/_docs.md"
  - "MOC.md"
---
[安装与运行](../guides/getting-started.md)

<a id="installation-login-and-subscriptions"></a>
## 安装、登录与订阅

创建首位管理员后，**智能体设置** 会在远程访问设置之前自动打开。所有者可随时通过 **菜单 → 智能体设置** 重新打开。该弹窗列出各 ACP 运行时及其安装状态，在受支持的平台上提供一键安装、打开运行时设置，并为 Mew 助手、AI 提交、定时任务与「用 AI 创建」指定默认的运行时、模型和推理强度。这些默认值为整个安装实例共享，单次任务仍可另行指定；选择手动选择则不预分配该任务。安装运行时与登录提供方账户属于两个独立步骤。

若要在不启动会话的情况下管理运行时，请点击智能体面板顶栏左侧的运行时图标。弹窗会列出所有智能体运行时，并显示剩余额度或状态，以及可用的安装或更新按钮。展开某个运行时，可查看已获取的全部额度和重置时间、账户与登录/退出操作、已安装版本和设置齿轮图标，还可选择是否在顶栏显示。点击登录会为该运行时打开新会话。

点击运行时旁的齿轮图标可打开其设置。在手机上，设置面板会从屏幕底部弹出；在宽屏上，则居中显示。运行时名称下方的状态标明是否已安装。打开 **概览** 可查看提供方账户或进行登录。

| 设置标签页 | 可执行的操作 |
| --- | --- |
| **概览** | 查看安装状态、安装缺失的运行时或登录。受支持的提供方还会显示已连接的账户与订阅状态。 |
| **高级执行设置** | 编辑该运行时支持的可执行文件、启动参数与环境变量。点击 **保存** 后将应用于新会话。 |
| **管理** | 重置已保存的执行设置，或为当前 Mew 宿主机上的所有账户卸载该运行时。 |

在运行时行中点击 **安装** 或 **更新**。任务启动后，可点击终端图标查看实时进度与结果；关闭弹窗不会中止后台任务。失败后可点击 **重试**。更新成功后，该行的终端图标会消失，此时仍可在已打开的弹窗中查看输出，或在 **更新** 页面重新查看日志。安装完成后，选中该运行时即可开启对话。

点击橙色 **!** 查看警告详情，点击红色 **!** 查看错误详情。如果已保存的路径或宿主机环境变量指向了安装程序无法提供的缺失可执行文件，请先修正或清空该覆盖项再执行安装。

运行时选择器独立于更新检查加载。执行更新需要系统权限，打开更新终端需要终端权限。如果所选 CLI 正在运行，选择器会列出相关进程名称与 PID，请先保存这些会话中的工作；点击红色对勾可停止所列进程并继续更新，或取消以继续当前工作。Codex 与 Claude 通过此入口更新其宿主机 CLI，随 Mew 内置分发的 ACP 连接器则随 Mew 一同更新。详见[更新](../deployment/native.md#unified-updates-for-installed-dependencies-and-agents)。

在全新宿主机上，Mew 会将 Codex CLI、Kimi、OpenClaw 与 OpenCode 安装到 `DATA_DIR/runtimes/npm/` 下各自可写的运行时专属 npm 目录中，无需修改 Shell 配置文件即可找到这些可执行文件。新安装的 OpenCode 使用 v2 包，既有的 v1 安装在更新时会保持原包。Kimi 需要 Node.js 22.19.0 或更高版本。OpenClaw 会选用服务器上已安装且可用的[兼容 Node.js](https://docs.openclaw.ai/install/node)。Hermes 使用 uv 安装到 `DATA_DIR/runtimes/hermes/` 下 Mew 的私有工具与可执行文件目录中；Mew 也可通过 [Astral 安装程序](https://docs.astral.sh/uv/reference/installer/)自动准备 uv。Antigravity 在 Unix 上会检查用于 `.tar.gz` 压缩包的 `tar` 或用于 ZIP 文件的 `unzip`，在 Windows 上则使用 PowerShell 解压 ZIP 文件。

在原生 Windows 上，Mew 会定位 `.exe` 与 `.cmd` 文件并使用 Windows 进程层。当安装目录为空时，Cursor 会使用官方 PowerShell 安装程序；Prime 在 x64 上使用其官方 PowerShell 安装程序。Antigravity 的可用性取决于官方 ACP Registry 中提供的平台构建包。详见[原生 Windows 契约](../../../.mew/docs/development/windows-native.md)。

- Claude 会在打开对话时于后台检查登录状态。打开后即可直接输入，消息会等待会话就绪后发送；若处于未登录状态，界面会展示登录选项。
- 使用 Codex 时，请在 **概览** 中同时检查 **连接器** 与 **Codex CLI**，两者均须安装后才能登录。Codex 对话会优先列出 **使用 ChatGPT 设备码登录**，当连接器提供 API 密钥方式时，该选项会显示在下方。未指定宿主机 CLI 时，Claude 会使用内置 CLI。
- **在运行时对话中登录。** 选择登录方式并按照 Mew 中的提示操作。使用 Codex 设备码登录前，请在 ChatGPT 安全设置中开启设备码登录，或联系工作区管理员开启；复制设备码后点击 **在我的浏览器中登录**，并在提供方页面输入该代码。Kimi Code 采用相同的授权流程，并区分 `.com` 与 `.ai` 选项。Cursor 会打开一个授权链接。使用 Claude Code 时，选择 Claude 账户或 Anthropic Console，并在出现提示时将浏览器中的授权码粘贴回 Mew。Mew 确认完成后会自动重新连接智能体。宿主机浏览器与终端登录方式请参阅下方的[运行时矩阵](#model-and-permission-defaults-and-runtime-selection)。
- 等待授权期间，选择 **取消登录** 可返回登录选项页。如果 Mew 提示服务器无法确认取消状态，请手动关闭已打开的提供方页面。
- **登录状态与订阅和用量限制相互独立**（[ADR 0130](../../../.mew/docs/history/decisions/0130-mew-agent-account-entitlement.md)）。可在 Claude、Kimi、Codex 与 Cursor 的 ACP 对话中点击 **i（会话信息）** 弹窗，或在受支持运行时的 **概览** 标签页的 **已连接账户 · 订阅** 区域查询服务器 CLI 的账户与套餐。即使 ACP 将明确的「需要订阅」「用量已达上限」或「额度不足」错误包装为 `Authentication required`，界面也不会切回登录页；此时会保留现有对话与排队消息并暂停自动连续发送。编辑排队消息、重新连接或刷新账户信息都不会自动重发消息；待用户发送新消息时，再按队列顺序恢复执行。账户查询分别通过以下方式完成：Kimi 启动临时进程 `web --host 127.0.0.1 --port 0 --no-open --log-level error` 调用 `/api/v1/oauth/userinfo`、`usage` 与 `region`；Codex 通过宿主机 CLI `app-server` 调用 `account/read` 与 `account/rateLimits/read`；Cursor 调用 `status --format json`；Claude 通过同一 CLI 引擎调用 `auth status --json`。可执行文件与环境变量遵循运行时设置，状态命令参数则保持固定。临时进程设有 20 秒超时、256 KiB 标准输出上限，并在关闭后等待一定时间再强制终止；Kimi 服务器连接令牌仅临时取自该子进程的启动输出。系统不会直接读取提供方的认证存储文件，也不会发送模型提示词，仅展示已核验的账户与套餐字段。免费套餐并不意味着服务不可用，诸如 `VIP10` 等未经验证的套餐代码不得被当作未订阅的依据。如果因 CLI 版本或网络问题无法查询，或该运行时不支持查询能力，则显示「无法确认」并提供重试入口。Cursor 可能仅返回账户信息而不含套餐。系统会区分基于 API 密钥的 Codex 与 ChatGPT 订阅。Codex、Claude、Kimi Code 与 Antigravity 的剩余订阅额度百分比显示在智能体输入框的电池图标中；在可用时，其左侧数字显示已用上下文令牌数与上下文窗口大小（例如 `15.6K / 1M`）。系统将 Codex 的 `usedPercent`、`windowDurationMins`、`resetsAt`，以及 Kimi CLI 规范化 `summary` 与 `limits` 中的 `used`、`limit`、`window`、`resetAt`，统一映射为公开的 `quota` 数组（`remainingPercent`、`windowMinutes`、`resetsAt`，以及可选的 `name` 和 `secondaryBucket`）。完整额度弹窗还会展示额外的 Codex 计费配额桶以及 Claude 分模型每周限额；选择汇总电池指示值时会排除 `secondaryBucket`。对于 OAuth 连接，Claude 仅通过同一 CLI 的 stream-json SDK 控制协议请求 `initialize` → `get_usage`，并从 `rate_limits.five_hour` 与 `seven_day` 读取使用率（0–100）和重置时间；同时附带 `--no-session-persistence`、空配置源、禁用钩子、空严格 MCP 配置及空工具集，以避免产生模型提示、复用既有会话或执行用户钩子与 MCP。不支持实验性 `get_usage` 的 CLI 或查询失败时不展示剩余百分比。每个临时进程均适用既有的 20 秒与 256 KiB 限制；由于账户状态与用量需依次启动进程查询，一次完整的 Claude 查询最长约需 40 秒。实际使用 API 密钥连接时不查询订阅信息。浏览器仅在内存中按账户与运行时缓存剩余额度最多 5 分钟，并合并并发或重复查询。会话令牌数与等效 API 费用仍可在原有 i 弹窗中查看。**管理订阅** 与 **订阅** 按钮会在同一账户的独立登录视频窗口中打开固定的提供方网址（Kimi 会遵循对应区域）；关闭页面会清理该窗口与弹窗并仅刷新状态。用户须自行确认订阅页登录的账户与显示的 CLI 账户一致，系统不会自动付款或重发提示词。账户查询结果仅保留在内存中，不写入对话记录或 `localStorage`。Antigravity 的账户/套餐查询及终端正文内容不在该信息卡覆盖范围内。Antigravity 额度需先从电池图标中开启后才会显示，开启后 Mew 会运行单独安装的官方 `agy usage --json` 并展示该 CLI 当前登录账户的数值（[ADR 0236](../../../.mew/docs/decisions/0236-antigravity-quota-through-agy-cli.md)）。Antigravity 登录与对话通过 ACP 支持。

<a id="remove-or-reinstall-an-agent-runtime"></a>
## 卸载或重新安装智能体运行时

点击运行时旁的齿轮图标，选择 **管理 → 卸载运行时**。确认弹窗会说明 Mew 将从宿主机删除已核验的安装文件，还是仅断开运行时关联并保留原文件。卸载操作适用于此 Mew 宿主机上的所有账户。删除文件前请先关闭正在使用该安装的会话；宿主机上共用同一副本的其他应用也将无法继续访问它。

| 智能体 | Mew 可移除的安装文件 |
| --- | --- |
| Antigravity | 当前生效的受管 ACP 发行版及其版本指针，或可识别的旧版安装。外部 ACP 可执行文件将保留在宿主机上。 |
| Claude Agent 与 Codex | 运行时专属 npm 前缀中已核验的 CLI 或修复连接器，或通过 npm 或标准 Unix 独立安装程序安装且可识别的宿主机 CLI。随 Mew 内置的连接器仍保留以供重装。 |
| Kimi Code、OpenClaw 与 OpenCode | Mew 运行时前缀中已核验的 npm 包，或所属的已选全局 npm 启动器对应包。同时支持当前与旧版 OpenCode 包。 |
| Hermes | 已核验的 `hermes-agent` uv 工具。对于源码检出目录，Mew 仅断开关联，以保留其代码、网关与 Shell 集成。 |
| Cursor CLI | 来自 Cursor 安装程序且已核验的版本与启动器。 |
| Prime Agent | 带标记的原生安装及其启动器，或已核验的旧版全局 `prime-agent` npm 包。 |

Mew 会保留提供方账户、对话历史与启动设置。自定义可执行文件、链接的开发检出目录或无法识别的安装都会保留在宿主机上。卸载后，点击 **概览 → 安装** 可重新关联可用可执行文件，或为当前宿主机平台运行提供方安装程序。缺失的 Claude 或 Codex 连接器可在 Mew 的数据目录中修复。tmux、Zellij、GNU Screen 与 herdr-core（`hc`）等终端后端与 AI 智能体分开配置。

<a id="model-and-permission-defaults-and-runtime-selection"></a>
## 模型、权限默认值与运行时选择

- Codex 与 Antigravity 将 **模型** 与 **推理强度** 分开选择，编辑排队消息和配置任务选项时亦然。Antigravity 仅将服务器提供名称末尾的 `(Minimal)`、`(Low)`、`(Medium)`、`(High)` 与 `(XHigh)` 识别为推理强度，并保留 `(preview)` 等模型限定词。界面仅显示所选模型支持的推理强度。切换模型时按以下顺序自动选取：当前推理强度 → `medium` → 服务器列表中的首个支持项。不区分推理强度的模型不提供单独的推理强度选择。
- 当 Antigravity 提供原生 `thought_level` 设置时，Mew 会使用该设置；否则通过服务器声明的原始模型 ID 发送推理强度变更，而不发起额外的提供方设置请求。系统不会猜测模型 ID 后缀或自行拼接新 ID。默认值与任务配置保留原始执行 ID，排队消息的推理强度在执行前也会映射为对应的模型 ID。
- 若仅保存了模型名称而无推理强度（例如旧版保存的 Codex 选择），模型选择请求会将其映射到 ACP 声明的同一模型的 `模型名[推理强度]` ID，精确 ID 匹配优先。需要转换时按以下顺序选取：当前会话推理强度 → `medium` → 同模型的首个支持项。已显式指定推理强度的配置以及其他运行时的 ID 不会被改动。若同一模型不可用，系统会直接显示连接器错误而不会改用其他模型，已保存的选择也不会被修改。
- **此前保存的运行时默认值继续生效**（[ADR 0063](../../../.mew/docs/history/decisions/0063-mew-agent-runtime-saved-defaults.md)）。配置按运行时保存在当前登录账户的 `DATA_DIR/agent-accounts/<规范化账户 ID SHA-256>/agent-defaults.json` 中，适用于同一账户的新标签页 `session/new` 与 `session/load`，并在服务器重启后保持生效。输入框的保存图标现用于管理[已保存的提示词草稿](../../../.mew/docs/features/terminals-agents-automation/agent-input-mentions-skills-and-attachments.md#saved-prompt-drafts)，保存或加载提示词不会改变运行时默认值。若未保存任何值，**权限模式默认选用该运行时的「全部允许」模式**（[ADR 0037](../../../.mew/docs/history/decisions/0037-mew-agent-bypass-permissions-default.md)）。由于 ACP 会话默认以受限模式启动（claude 为 `default`，codex 为 `auto`），服务器会在每次 `session/new` 和 `session/load` 后重新应用该模式（`#applyDefaults`）。各运行时模式名称不同，因此系统按候选顺序（`FULL_ACCESS_MODES`）选择而非硬编码单一值——依次为 claude `bypassPermissions` · codex `agent-full-access` · kimi `yolo` · hermes `dont_ask` · prime `full-access`。Claude 的 `dontAsk` 语义相反（拒绝一切未预先批准的操作），因此排在最后。对于没有原生完全访问模式的运行时（如 Antigravity），会使用 Mew 的 **完全访问**（`mew-full-access`）：适配器维持初始模式，由 Mew 代为批准每次权限请求（[ADR 0274](../../../.mew/docs/decisions/0274-mew-full-access-mode.md)）。顶栏选择器可按轮次切换模式。在 `MEW_AGENT_MODE` 中设置模式 ID 会使其成为运维强制值，优先级高于已保存权限。模式列表严格以各后端实际声明为准——若某模式未被声明（例如以 root 身份运行时），则会静默跳过。
- **新标签页在选定运行时后才启动会话**（[ADR 0096](../../../.mew/docs/history/decisions/0096-mew-agent-tabs-created-after-selection.md)）。安装运行时仅刷新选择器而不会自动开启对话；当用户选中已安装的运行时，才会显示连接状态、历史记录与输入框。每个标签页的运行时保存在 `mew:agent-tabs` 中，旧标签页会基于最后一次 `mew:agent-runtime` 值自动迁移一次。
- **会话窗口顶栏图标是一个运行时下拉菜单**（[ADR 0074](../../../.mew/docs/history/decisions/0074-mew-agent-header-runtime-switch.md)——解除了 0062 中禁止标签页内切换的限制）。点击后会展开与新标签页列表相同的注册表（含图标、安装状态及使用/安装按钮）；选择另一个智能体会**直接切换该标签页的会话**，而不会新建标签页。由于 WebSocket 连接副作用依赖 `runtime`，切换后会重新建立连接并挂载新会话，旧会话仍由服务器继续托管。下拉菜单内的安装操作走相同的固定命令路径。
- `server/agentRuntimes.ts` 中的 `RUNTIMES` 注册表决定了执行入口与命令。客户端仅复制该列表用于显示**图标**，全部决策由服务器完成：

  | 运行时 | 智能体标签页入口/命令 | 认证方式 | 环境变量 |
  | --- | --- | --- | --- |
  | `claude` | 受管或内置 `claude-agent-acp` → 官方 Claude CLI 引擎 | 通过 `claude auth login --claudeai` 或 `--console` 在用户浏览器完成并输入授权码 | ACP：`MEW_AGENT_CMD` · `MEW_AGENT_CLAUDE_CMD` 及对应 `ARGS`；引擎：`MEW_AGENT_CLAUDE_CLI_CMD` · `CLAUDE_CODE_EXECUTABLE`；认证环境：`MEW_AGENT_CONFIG_DIR`/`CLAUDE_CONFIG_DIR` |
  | `antigravity` | Google 官方 ACP Registry 构建版 | 提供方暴露的 ACP 登录方式、Enterprise、API 密钥或 Agent Platform | `MEW_AGENT_ANTIGRAVITY_ACP_CMD` · `MEW_AGENT_ANTIGRAVITY_ACP_ARGS` · `GEMINI_HOME` · `GEMINI_API_KEY` |
  | `codex` | 受管或内置 `codex-acp` → 本机安装的 `codex` 引擎，凭据位于 `~/.codex` | 通过 `codex login --device-auth` 在用户浏览器使用设备码登录 | `MEW_AGENT_CODEX_CMD` · `MEW_AGENT_CODEX_ARGS` · `MEW_AGENT_CODEX_CLI_CMD` · `CODEX_PATH` · `NO_BROWSER`（默认 `1`） |
  | `hermes` | `hermes acp` — Mew 不内置 | `hermes acp --setup` | `MEW_AGENT_HERMES_CMD` · `MEW_AGENT_HERMES_ARGS` |
  | `kimi` | `kimi acp` | 通过 `kimi login --region mainland-cn`（.com）或 `kimi login --region global`（.ai）在用户浏览器完成设备授权 | `MEW_AGENT_KIMI_CMD` · `MEW_AGENT_KIMI_ARGS` |
  | `openclaw` | `openclaw acp` | `openclaw onboard --tui` | `MEW_AGENT_OPENCLAW_CMD` · `MEW_AGENT_OPENCLAW_ARGS` |
  | `opencode` | `opencode acp` | `opencode auth login` | `MEW_AGENT_OPENCODE_CMD` · `MEW_AGENT_OPENCODE_ARGS` |
  | `cursor` | `agent acp` | 通过 `agent login`（`NO_OPEN_BROWSER=1`）在用户浏览器打开授权链接 | `MEW_AGENT_CURSOR_CMD` · `MEW_AGENT_CURSOR_ARGS` |
  | `prime` | Mew 内置适配器 → 官方 `prime-agent --mode rpc` — 通过官方安装脚本（`curl -fsSL https://app.primeintellect.ai/prime-agent/install.sh \| sh`）安装 | TUI `/login`（选择提供方） | `MEW_AGENT_PRIME_ARGS`（不再读取旧的 `MEW_AGENT_PRIME_CMD`） |
  | `hc` | 默认 Shell 终端后端 | 使用宿主机 Shell 环境 | 标准 Shell 环境 |

  共享设置为 `MEW_AGENT_MODE`（省略时应用本文档所述的完全访问候选顺序）。如果入口文件缺失或在登录前不支持 ACP 协议，界面会同时显示错误与终端认证入口——不会将该运行时从列表中隐藏，也不会关闭标签页。若登录完成后仍然启动失败，最新启动错误会保留在同一界面。Prime Agent 每个连接对应一个会话，因此一个 Mew 标签页对应一个 Prime 会话（打开第二个标签页会启动另一个进程）。

| 路由 | 权限要求 | 功能 |
| --- | --- | --- |
| `GET /api/agent-runtimes` | `agent` 或 `terminal` 权限 | 返回运行时在 Mew 中的可用状态、卸载结果、适用的物理连接器与 CLI 存在状态、支持的操作及最近安装进度 |
| `GET /api/agent-runtimes/:id/models` | `agent` 权限 | 返回任务选择所需的 ACP 模型候选列表 `{models: [{modelId, name}]}`。不支持的运行时返回 400，查询失败返回 502 |
| `POST /api/agent-runtimes/:id/terminal/:tab` | manager · owner | 在已校验的工作目录中启动或重连该标签页的终端；新建受管会话使用 hc |
| `DELETE /api/agent-runtimes/:id/terminal/:tab` | manager · owner | 终止该标签页所属的终端 |
| `POST /api/agent-runtimes/:id/install` | `agent` 权限 | 运行注册表的固定命令并返回结果。附带 `?background=1` 时，启动命令即返回 HTTP 202 与尝试 ID；已安装或重连成功返回 HTTP 200 |
| `GET /api/agent-runtimes/:id/install?attempt=<id>` | `agent` 权限 | 读取已受理安装或卸载任务的结果；不存在或已被取代的尝试返回 HTTP 404 |
| `GET /api/agent-runtimes/:id/removal` | `agent` 权限 | 返回当前卸载目标的 `removesFiles` 与不透明修订号 |
| `DELETE /api/agent-runtimes/:id/install` | `agent` 权限 | 删除已核验文件或断开运行时。设置对话框发送预览修订号与 `background=1`，随后轮询返回的尝试 ID；若目标发生变化须重新确认 |
| `POST /api/agent-runtimes/:id/logout` | manager · owner | 仅运行注册表声明的非交互式 CLI 退出命令，不读取或传输凭据内容 |
| `POST /api/agent-runtimes/:id/auth/:method/run` | `agent` | 为 `{tab, cwd}` 启动或复用已注册或 ACP 声明的登录任务 |
| `DELETE /api/agent-runtimes/:id/auth/:method/run` | `agent` | 结束 `{tab}` 所属的登录任务 |
| `GET /api/agent-runtimes/:id/account` | manager · owner | 借助官方 CLI 的状态功能临时返回账户显示名、套餐、订阅/限额状态及固定订阅网址。带 `Cache-Control: no-store`，仅合并并发查询；对受支持运行时包含规范化 `quota` 数组 |
| `GET /api/agent-runtimes/:id/auth/:method/status?tab=<id>` | `agent` | 返回任务状态、首选浏览器、活跃期间经校验的网址或设备码、授权码输入可用性，以及受支持时的过滤后失败原因 |
| `POST /api/agent-runtimes/:id/auth/:method/input` | `agent` | 将 `{tab, input}` 发送至已注册 CLI 当前活跃的授权码提示 |
| `GET /api/agent-defaults/:id` | manager · owner | 读取按运行时保存的模型与权限默认值 |
| `PUT /api/agent-defaults/:id` | manager · owner | 以原子方式将当前模型与权限保存为该运行时的默认值 |
| `GET /api/agent-runtimes/:id/settings` | manager · owner | 读取运行时设置（可执行文件、附加参数、环境变量）。**环境变量值仅展示末尾 4 个字符的脱敏结果** |
| `PUT /api/agent-runtimes/:id/settings` | manager · owner | 合并保存——未传入的字段保持不变；显式传入空命令或空参数可清除对应覆盖，`removeEnv` 可在不暴露其他密钥的前提下删除指定变量 |
| `DELETE /api/agent-runtimes/:id/settings` | manager · owner | 清除该运行时的用户设置并恢复注册表默认值 |

- 安装终端大约每秒刷新一次标准输出与标准错误。除非你向上滚动查看较早内容，否则视图会自动跟随最新一行。任务成功或失败后，终端仍保留最近一次尝试的输出。
- `GET /api/agent-runtimes` 中可选的 `installation` 字段格式为 `{state: "running" | "succeeded" | "failed", output}`。服务器在内存中为每个运行时保留最近一次安装输出的最后 12,000 个字符；重试会清空该缓冲，服务器重启会丢弃它。重新打开页面会恢复对进行中安装任务的轮询，并在完成或失败后停止轮询。整个过程仅使用既有运行时 API 权限及注册表中的固定安装命令。
- 运行时设置对话框通过共享的 `DialogFrame` 渲染在 `document.body` 中，避免被运行时列表和面板层遮挡。在设置对话框及卸载/退出确认对话框中的交互不会关闭后方的运行时下拉菜单。Esc、返回与焦点锁定/恢复均遵循共享模态框契约。
- 保存在 Mew 中的模型、推理强度与权限默认值（`agent-defaults.json`）以及可执行文件、参数与提供方环境变量（`agent-settings.json`），按当前登录账户存储在 `DATA_DIR/agent-accounts/<规范化账户 ID SHA-256>/` 下。同一账户在所有项目中共用这些配置，不受其他账户保存或删除操作的影响。既有的共享设置会一次性复制到最早创建的所有者账户并保留原件，其他账户则从默认值起步。提供方 CLI 的登录文件与安装本身仍按操作系统用户隔离，因此仅靠此机制不会实现按账户隔离提供方认证。详见[存储与执行契约](../../../.mew/docs/development/agent-guidance.md#passing-project-context)。
- 安装、卸载以及执行设置变更会立即刷新所有打开的运行时列表。缺失的自定义路径可在 **高级执行设置** 或宿主机环境中重新指定。
- 在 **管理** 中点击 **启动设置** 下的 **重置**，可清除当前 Mew 账户保存的可执行文件、附加参数与环境变量；重置操作会保留模型默认值与提供方登录状态。涉及整个安装实例的操作见[卸载或重新安装智能体运行时](#remove-or-reinstall-an-agent-runtime)。
- 在高级设置中，清空可执行文件或参数会恢复其默认值。移除某条环境变量行会在保存时删除该已保存变量，其余脱敏变量保持不变；编辑新值时内容默认隐藏。
- 对于 ACP 运行时，`resolvedSpec` 会将已保存的可执行文件、参数与提供方环境变量应用到下次标签页启动与安装检查；终端运行时则使用 `resolvedTerminalSpec`。Claude 的可执行文件设置仍指向官方 CLI 引擎路径，ACP 适配器本身通过环境变量指定；旧 TUI 留下的附加参数（`extraArgs`、`MEW_AGENT_CLAUDE_CLI_ARGS`）会被保留但不会传递给 ACP。模型与权限在对话设置中选择。对话、定时运行、登录、状态查询与退出登录均使用相同的 CLI 引擎与提供方环境变量。密钥仅保存在服务器端，前端界面仅可见 `****后 4 位`。注册表为各提供方提供专属的卸载与退出命令。
- ACP 运行时的模型候选与执行 ID 均采用 ACP 实际声明的值。仅 Codex 面板展示会按基础模型分组，并通过独立的推理强度选择器调节强度（详见[展示契约](../../../.mew/docs/features/terminals-agents-automation/agent-conversations-queue-and-restoration.md#model-and-effort-selection)）。`session/set_model` 成功后，声明的复合 ID 列表会更新推理强度选择及可选项；`session/set_config_option` 响应与 `config_option_update.configOptions` 同样会同步反映至模型与推理状态。默认值同时保留实际的复合模型 ID 与单独的推理强度值。模型候选 API 保留原有的精确 ID。Claude 与 Antigravity 共用统一的 ACP 模型、权限与历史界面；实际列表与会话恢复范围取决于各自服务器的能力。
- 为任务选择模型时，模型候选 API 会复用 `probeModels` 的按运行时内存缓存与并发请求合并机制。若无缓存，则会开启一个临时 ACP 会话获取模型列表，并在收到后立即终止，不创建用户标签页、WebSocket 连接或提示词。响应带有 `no-store`，查询遵循 20 秒超时限制。如果因安装或登录未完成导致查询失败，可在表单中重试或手动输入模型 ID。切换运行时或关闭表单后收到的延迟响应会被界面丢弃。

<a id="update-claude-and-codex-adapters"></a>
## 更新 Claude 与 Codex 适配器

在 **更新** 中，可以独立于 CLI 单独选择 **Claude ACP** 或 **Codex ACP**。Mew 会将 npm 包安装到 `DATA_DIR/runtimes/npm/<id>` 下。新会话在可用时优先使用较新的受管适配器；若受管可执行文件缺失，则回退到内置可执行文件。自定义外部命令仍由用户自行控制。

<a id="antigravity-official-acp"></a>
## Antigravity 官方 ACP

在 **更新** 中选择 **Antigravity ACP** 可升级受管安装。Mew 会读取[官方 ACP Registry](https://github.com/agentclientprotocol/registry/blob/main/antigravity-acp/agent.json)，下载对应平台的构建包，校验提供的 SHA-256 摘要，并在切换版本前验证可执行文件。现有的 1.1.1 安装在升级前可继续正常工作。详见 [ADR 0256](../../../.mew/docs/decisions/0256-independent-acp-adapter-management.md)。

- 启动命令与参数由注册表提供，可用模型与登录方式取决于已安装版本与账户。
- **Google 账户**：在新标签页选择 `Log in with Google` → 打开登录页面 → 在独立登录视频窗口中完成 Google 授权 → 通过官方服务器的回环回调完成认证。Free、Pro 与 Ultra 权限取决于 Google 账户本身。认证期间 URL 仅保留在内存中。取消或超时会终止 ACP 进程的登录监听，重试将建立新连接；失败后返回认证界面。
- **API 密钥**：在运行时设置的环境变量中保存 `GEMINI_API_KEY` → 新建标签页 → 选择 `Gemini API key`。官方 1.1.1 服务器会忽略通过 authenticate `_meta` 传入的密钥，因此不提供单独的密钥输入表单。
- **Enterprise / Agent Platform**：按官方服务器实际声明原样提供认证方式。Enterprise 项目与区域使用 `<GEMINI_HOME>/antigravity-acp/settings.json` 中的 `gcp` 设置；Agent Platform 使用 `GOOGLE_API_KEY`，或使用 `GOOGLE_CLOUD_PROJECT`、`GOOGLE_CLOUD_LOCATION` 与 ADC。此配置尚未在真实企业账户中实测验证。
- **设置与旧值**：旧版 `MEW_AGENT_ANTIGRAVITY_CMD`、`ARGS` 以及已保存的 `cmd`、`extraArgs` 仅用于 TUI，不会传递给 ACP。请通过服务器端的 `MEW_AGENT_ANTIGRAVITY_ACP_CMD` 与 `ARGS` 指定 ACP 可执行文件和参数。已保存的提供方环境变量会继续保留；如需单独目录，可设置 `GEMINI_HOME`（默认 `~/.gemini`）。
- **账户与历史**：官方 ACP 服务器在 `~/.gemini/antigravity-acp/` 下管理认证与对话，与常规 CLI 的 `antigravity-cli/` 相互独立，必要时需重新登录。既有 CLI 对话不会自动迁移到 ACP。不提供账户邮箱或剩余订阅额度信息卡，官方 `/logout` 等服务端命令由服务器自行处理。退出登录请使用提供方的 `/logout` 命令。在 Mew 中卸载该运行时会保留其账户与历史目录。
- **额度与提示词体积**：Mew 默认的 ACP 启动方式使用 Google 内置智能体。关闭 Mew 默认指令可减少每次请求附带的文本，并将引用回复限制为简短摘录。当 Antigravity 返回明确的额度耗尽错误时，对话会暂停排队消息直至用户发送新消息。简单任务可在所选模型支持时选用较低的推理强度，无关任务则建议新开对话以减少发送给模型的历史上下文。详见 [Google 上下文与令牌指南](https://antigravity.google/docs/learn/context-and-tokens/)。
- **验证范围**：已实测官方 Linux x64 发行版的 `initialize` 与未认证 `session/new` 响应；安装成功/失败、旧设置处理、分段 OAuth URL 接收、重连、取消与失败重试均已通过隔离测试验证。真实的 Google 登录、付费提示、Enterprise 与 macOS 运行尚未经过自动化验证。

官方参考资料：[Google Zed 集成与认证](https://antigravity.google/docs/ide/extensions/zed/)、[ACP Registry](https://github.com/agentclientprotocol/registry/blob/main/antigravity-acp/agent.json)。官方二进制文件受 Google 条款约束，不以 Mew 源码许可证重新授权。

<a id="prime-installation-detection-and-updates"></a>
### Prime 安装检测与更新

- 安装状态由 `MEW_PRIME_AGENT_EXECUTABLE` 或运行时搜索路径中的 `prime-agent` 可执行文件决定，而非内置 Node 适配器。
- 最新版本检查使用官方安装脚本中的分发仓库渠道，而非公开 npm 注册表或 GitHub Releases。更新时单独运行官方 CLI 的 `update` 命令（详见[更新契约](../deployment/native.md#unified-updates-for-installed-dependencies-and-agents)）。
