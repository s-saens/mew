# Mew · My Easy Workspace

[English](README.md) · [한국어](README.ko.md) · [日本語](README.ja.md) · **简体中文**

**在自己的机器上运行 AI 智能体，通过任意浏览器随时继续工作。**

Mew 是一款面向代码、Markdown 文档与 AI 智能体的自托管开发工作区。你可以在桌面端发起任务、关闭浏览器，再通过手机查看差异；文件、终端与智能体会话全部保留在宿主机上。

[快速开始](#get-started) · [Why Mew?](docs/zh-CN/why-mew.md) · [界面导览](docs/zh-CN/guides/overview.md) · [用户指南](docs/zh-CN/guides/MOC.md) · [完整文档](docs/zh-CN/README.md)

<a id="get-started"></a>

## 快速开始

支持 **Linux、macOS、Windows（WSL 2 或原生 x64）、Android Termux 以及 Docker / Podman**。预构建安装器与容器镜像均来自同一 `v<version>` GitHub Release，无需预先安装 npm 或 Git（[发布状态](.mew/docs/operations/cli-release.md)）。

| 安装方式 | 适用环境 | 命令 / 入口 |
| --- | --- | --- |
| 1. curl | Linux、macOS 或 WSL 2 Ubuntu | 下方 `install.sh` 一键命令 |
| 2. PowerShell | Windows 10 1809+ / 11（64 位原生 x64，Windows PowerShell 5.1 或 PowerShell 7） | [PowerShell 一键安装](docs/zh-CN/guides/getting-started.md#install-with-powershell-windows-x64-preview) |
| 3. Termux | Android Termux | `curl -fsSL https://github.com/s-saens/mew/releases/latest/download/install-termux.sh \| bash` |
| 4. 容器 | Docker Engine、Compose 或无根 Podman（`amd64`·`arm64`） | [容器部署](docs/zh-CN/deployment/container.md)（`ghcr.io/s-saens/mew:latest` / `compose.yaml`） |
| 5. 源码安装 | 具备[平台前置条件](docs/zh-CN/guides/getting-started.md#install-from-source)的宿主机 | 克隆仓库后运行 `./mew setup` |

### 一键安装（Linux / macOS / WSL 2）

```bash
curl -fsSL https://github.com/s-saens/mew/releases/latest/download/install.sh | bash
```

安装独立 Node 运行时与启动器，准备本地 Postgres（POSIX/WSL），在后台启动 Mew 并注册登录自启（systemd、launchd、WSL 任务计划程序或原生 Windows 任务计划程序），并在终端打印一次性**安全令牌**（60 分钟有效）。打开 `http://localhost:5000` 输入令牌，使用账号（或邮箱）与密码创建管理员账户或直接通过 **Mewlink** 登录，随后可选择启用两步验证（[详情](docs/zh-CN/guides/getting-started.md#install-with-curl-after-the-first-release)）。初始化前可随时运行 `mew token` 重新生成令牌。运行后可在浏览器中通过 **菜单 → 更新 → 更新** 直接升级，失败时自动回滚。

### Docker / Podman

```bash
docker run -d --name mew -p 127.0.0.1:5000:5000 -v mew_data:/data -v "$PWD:/workspace" ghcr.io/s-saens/mew:latest
```

全新 `/data` 卷首次启动后，请通过 `docker logs mew` 获取一次性**安全令牌**与初始化链接。令牌过期时可运行 `docker exec mew node /app/server/usersCli.js token` 重新生成。Compose + PostgreSQL 16、Podman、非 root UID/GID 映射及镜像更新请参阅[容器部署](docs/zh-CN/deployment/container.md)。

### 源码安装

先按平台完成 [Windows / WSL 2](docs/zh-CN/guides/getting-started.md#windows-wsl-2)、[macOS](docs/zh-CN/guides/getting-started.md#macos) 或 [Linux](docs/zh-CN/guides/getting-started.md#linux) 前置条件，再执行：

```bash
git clone https://github.com/s-saens/mew.git
cd mew
./mew setup
```

安装依赖、交互配置、构建并启动 Mew，同时打印一次性**安全令牌**（可运行 `./mew token` 重新生成）。打开 `http://localhost:5000` 输入令牌创建管理员账户（账号/邮箱或 **Mewlink**）并按需配置两步验证后，在顶部项目选择器中点击 **添加项目** 选择工作目录（[入门指引](docs/zh-CN/guides/first-steps.md)）。

- **Windows 原生（无需 WSL）：** x64 PowerShell 安装器内置 Node.js，将 `mew` 与 `mew-ide` 加入用户 `Path`，支持后台守护进程与登录自启（`mew status`、`mew stop`、`mew disable-autostart`、`mew remove` 或 `mew-ide ...`），以及界面一键更新（[PowerShell 指南](docs/zh-CN/guides/getting-started.md#install-with-powershell-windows-x64-preview)）。
- **Windows EXE 安装向导（待发布）：** 单文件 x64 向导已在源码中实现，首个签名 EXE 与纯净 Windows 验收尚未完成（[发布状态](.mew/docs/operations/cli-release.md#windows-installation-wizard)）。

![Aurora 主题下的 Mew 界面：Atlas Web 项目浏览器、发布计划、AI 智能体对话](docs/assets/screenshots/desktop.png)

## 为什么选择 Mew？

- **所写即所改** — 在任意笔记或源码文件中输入 `/ai` 并按空格，即可让智能体直接编辑光标处内容，随后在 Git 中审阅变更。
- **多项目同屏可见** — 将 API、Web 应用与文档并排打开，各项目保留独立的文件与智能体对话。
- **离屏持续运行** — 关闭浏览器后，智能体仍会在宿主机上继续运行；当用量限制返回重置时间时，Mew 可自动安排后续执行。
- **宿主机自由选择** — 支持家用电脑、服务器甚至 Android 手机（Termux），无需安装桌面客户端即可[从其他设备浏览器访问](#open-it-from-another-device)。
- **无需拼装插件** — 编辑器、终端、Git 工具与智能体面板开箱即用，直接接入你常用的[智能体运行时](docs/zh-CN/configuration/agent-runtimes.md)。

[了解 Mew 的差异化特性](docs/zh-CN/why-mew.md)

## 核心功能

- **文档与代码编辑** — 支持渲染视图与源码视图切换编辑 Markdown（清单、表格、链接、文档属性），可分屏对照代码与笔记，内容自动保存至本地文件。（[编辑器](docs/zh-CN/guides/editor.md) · [项目与搜索](docs/zh-CN/guides/projects.md)）
- **终端、智能体与预热 worktree 槽位** — 从会话网格打开项目终端与历史 AI 对话，支持文件附件、MCP 工具、内置的韩语、英语、日语、简体中文文档技能与共享提交技能（**管理技能 → Mew**），以及按需开启或在 `main` 忙碌时自动推荐的独立工作，智能体完成后自动合并到 `main`。（[终端与智能体](docs/zh-CN/guides/terminal-agents.md) · [运行时设置](docs/zh-CN/configuration/agent-runtimes.md) · [技能与 MCP](docs/zh-CN/configuration/agent-harness.md) · [worktree 池基准测试](.mew/docs/work/adaptive-warm-worktree-pool.md)）
- **Git 审阅** — 在工作区内查看变更文件、差异与提交历史。自动保存与 Git 提交相互分离，提交时机完全由你掌控。（[Git 工作流](docs/zh-CN/guides/projects.md#git-operations-panel)）
- **多项目模式** — 切换 **布局 → 多项目模式**，单屏最多并排运行 8 个独立项目面板（各自拥有独立的文件、工具、工作目录与对话）。（[多项目操作](docs/zh-CN/guides/projects.md#desktop-workspace-modes)）
- **移动端访问与分享** — 每个服务器对应一名所有者；可通过移动端底栏在已登录设备上接续编辑、保留文档评论，或分享只读文件/文件夹链接。（[协作与分享](docs/zh-CN/guides/collaboration.md) · [移动端操作](docs/zh-CN/guides/editor.md#mobile-and-fullscreen)）
- **内置扩展能力** — [PDF 批注](docs/zh-CN/guides/editor.md#reading-and-annotating-pdfs)、[项目应用标签页](docs/zh-CN/guides/browser.md)、[Postgres 数据表](docs/zh-CN/guides/database.md)（预构建安装器自动准备本地 Postgres；源码安装可自定义连接），以及[命令按钮与定时任务](docs/zh-CN/guides/commands.md)。

![三个项目共 11 个智能体会话，Orbit API 的索引迁移正在等待批准](docs/assets/screenshots/orchestration.png)

**多智能体编排** — 把任务分给多个智能体，按项目查看哪些会话需要你处理。

![多项目模式下按四列两行排布的八个项目，各自展示独立的英文智能体对话](docs/assets/screenshots/multi-project.png)

*多项目模式：Atlas Web、Orbit API、Studio UI、Beacon Docs、Pulse Analytics、Horizon Mobile、Nimbus Infra 与 Meadow Notes 各自独立运行智能体对话。*

<p>
  <img src="docs/assets/screenshots/mobile.png" alt="手机端 Mew 界面，展示 Atlas Web 发布计划与底部工具栏" width="280">
  <img src="docs/assets/screenshots/mobile-agent.png" alt="手机端 Mew 界面，展示围绕 Atlas Web 发布清单的智能体对话" width="280">
</p>

*移动端视口截图：通过底栏在发布计划与智能体对话之间切换。（[截图详情](docs/zh-CN/guides/overview.md#capture-details)）*

<a id="open-it-from-another-device"></a>

## 从其他设备访问

[Mewlink](https://link.mew.run) 负责设备注册与连接建立，无需自有域名或路由器端口转发；工作区数据直接在宿主机与浏览器之间传输。

首次创建管理员后，Mew 会先打开 **智能体设置**（**菜单 → 智能体设置**），随后展示远程访问选项（**Mewlink**、**Tailscale**、**Cloudflare Tunnel**，后续可通过 **菜单 → Mewlink** 重新打开）。仅在本地使用时不需要任何远程服务账号。

1. 在宿主机以所有者身份登录，打开 **菜单 → Mewlink → 注册设备**。
2. 访问注册链接，登录 Mewlink 并设置用户名与设备名称。
3. 在另一台设备打开显示的设备地址（例如 `https://link.mew.run/you/laptop`），使用宿主机的**本地 mew 邮箱和密码**登录（访问端设备无需 Mewlink 账号）。

- 已注册设备可在 `https://link.mew.run/you` 查看（仅账号所有者可见）。
- 使用条件：宿主机需保持唤醒、联网并运行 mew。拦截直连的网络可能会阻止访问；Mewlink 注册与本地 mew 登录相互独立。

[远程访问与替代方案](docs/zh-CN/guides/getting-started.md#remote-access)

## 文档导航

| 主题 | 入口 |
| --- | --- |
| 了解 Mew 的差异化优势与使用场景 | [Why Mew?](docs/zh-CN/why-mew.md) |
| 安装并完成首次使用 | [安装指南](docs/zh-CN/guides/getting-started.md) · [入门指引](docs/zh-CN/guides/first-steps.md) |
| 日常功能与操作 | [用户指南](docs/zh-CN/guides/MOC.md) |
| 账号、外观、搜索、智能体、技能与 MCP | [配置](docs/zh-CN/configuration/MOC.md) |
| 服务器部署、HTTPS、更新与恢复 | [部署](docs/zh-CN/deployment/_deployment.md) · [运维](docs/zh-CN/operations/MOC.md) |
| 开发环境配置与贡献指南 | [开发环境配置](docs/zh-CN/development/getting-started.md) · [贡献指南](docs/zh-CN/development/contributing.md) |

## 安全机制

- **身份认证** — 加盐哈希存储密码，登录尝试限流，修改密码后自动使既有密码会话失效。
- **权限控制** — 服务端强制执行文件与功能权限，权限变更时即时复核活动连接。
- **传输与隔离** — 对状态变更请求与 WebSocket 执行 Origin 校验；原始文件视图采用沙箱或独立源隔离。
- **账号数据保护** — 工作区文件 API 禁止访问服务端账号数据；已保存的 GitHub 令牌加密存储，并在删除账号时清除。

终端与智能体访问沿用服务器操作系统用户权限，请妥善保管所有者凭据。（[安全说明](docs/zh-CN/operations/security.md) · [升级已有安装](docs/zh-CN/configuration/accounts.md#upgrading-an-existing-installation)）

## 开发

Mew 为独立项目。修改代码前请先阅读[开发环境配置](docs/zh-CN/development/getting-started.md)与[贡献要求](docs/zh-CN/development/contributing.md)。内部契约、智能体指令与决策记录位于 [AGENTS.md](AGENTS.md)、[项目知识库](.mew/docs/AGENT.md)、[开发契约](.mew/docs/development/MOC.md)、[文档规范](.mew/docs/README.md)与[决策记录](.mew/docs/decisions/_decisions.md)。

```bash
npm ci
npm run dev     # 本地私有开发界面，端口 4999
npx tsc -b      # 类型检查
npm test
npm run lint
npm run check:docs
```

服务器直接托管 `dist/`，执行构建会立即更新运行中实例的前端资源。编程智能体需遵循[仓库执行规则](.mew/docs/development/getting-started.md#execution-and-verification)与[单条消息构建/部署规则](docs/zh-CN/guides/project-setup.md#build-verification)；运行启动器或启动、停止、重启服务器始终需要单独明确提出。

<a id="license"></a>

## 许可证

[Mew Source Available License 1.0](LICENSE) — 附带商业限制的源码可用（Source-available）许可证：

- **允许范围** — 允许个人及企业内部使用，包括付费工作与私有修改。你保留对自己文档、代码及其他产出的全部权利。
- **限制范围** — 出售 Mew 或修改版本，或将其作为付费托管服务 / SaaS 提供，须另行取得商业许可（改名或打包均不免除此限制）。
- **权利归属与既有授权** — 项目所有者保留其拥有或获授权许可代码的商业权利；第三方许可证及早期 MIT 发行版已授予的权利继续有效。

[许可证决策记录](.mew/docs/decisions/0053-source-available-license.md) · [贡献要求](docs/zh-CN/development/contributing.md)
