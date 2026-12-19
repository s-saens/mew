# Mew · My Easy Workspace

[English](README.md) · [한국어](README.ko.md) · [日本語](README.ja.md) · **简体中文**

**在自己的机器上运行 AI 智能体，通过任意浏览器随时继续工作。**

Mew 是一款面向代码、Markdown 文档与 AI 智能体的自托管开发工作区。你可以在桌面端发起任务、关闭浏览器，再通过手机查看差异；文件、终端与智能体会话全部保留在宿主机上。

[快速开始](#get-started) · [Why Mew?](docs/why-mew.md) · [界面导览](docs/guides/overview.md) · [用户指南](docs/guides/MOC.md) · [完整文档](docs/README.md)

![Midnight 主题下的 Mew 界面：Atlas Web 项目浏览器、发布计划、AI 智能体对话与水豚 Mewpet](docs/assets/screenshots/desktop.png)

## 为什么选择 Mew？

- **所写即所改** — 在任意笔记或源码文件中输入 `/ai` 并按空格，即可让智能体直接编辑光标处内容，随后在 Git 中审阅变更。
- **多项目同屏可见** — 将 API、Web 应用与文档并排打开，各项目保留独立的文件与智能体对话。
- **离屏持续运行** — 关闭浏览器后，智能体仍会在宿主机上继续运行；当用量限制返回重置时间时，Mew 可自动安排后续执行。
- **宿主机自由选择** — 支持家用电脑、服务器甚至 Android 手机（Termux），无需安装桌面客户端即可[从其他设备浏览器访问](#open-it-from-another-device)。
- **无需拼装插件** — 编辑器、终端、Git 工具与智能体面板开箱即用，直接接入你常用的[智能体运行时](docs/configuration/agent-runtimes.md)。

[了解 Mew 的差异化特性](docs/why-mew.md)

## 核心功能

- **文档与代码编辑** — 支持渲染视图与源码视图切换编辑 Markdown（清单、表格、链接、文档属性），可分屏对照代码与笔记，内容自动保存至本地文件。（[编辑器](docs/guides/editor.md) · [项目与搜索](docs/guides/projects.md)）
- **终端、智能体与技能** — 从底栏打开项目终端与历史 AI 对话，支持文件附件、MCP 工具，以及内置的韩语、英语、日语、简体中文文档技能与共享提交技能（**管理技能 → Mew**）。（[终端与智能体](docs/guides/terminal-agents.md) · [运行时设置](docs/configuration/agent-runtimes.md) · [技能与 MCP](docs/configuration/agent-harness.md)）
- **Git 审阅** — 在工作区内查看变更文件、差异与提交历史。自动保存与 Git 提交相互分离，提交时机完全由你掌控。（[Git 工作流](docs/guides/projects.md#git-operations-panel)）
- **多项目模式** — 切换 **布局 → 多项目模式**，单屏最多并排运行 8 个独立项目面板（各自拥有独立的文件、工具、工作目录与对话）。（[多项目操作](docs/guides/projects.md#desktop-workspace-modes)）
- **移动端访问与分享** — 每个服务器对应一名所有者；可通过移动端底栏在已登录设备上接续编辑、保留文档评论，或分享只读文件/文件夹链接。（[协作与分享](docs/guides/collaboration.md) · [移动端操作](docs/guides/editor.md#mobile-and-fullscreen)）
- **内置扩展能力** — [PDF 批注](docs/guides/editor.md#reading-and-annotating-pdfs)、[项目应用标签页](docs/guides/browser.md)、[Postgres 数据表](docs/guides/database.md)（预构建安装器自动准备本地 Postgres；源码安装可自定义连接），以及[命令按钮与定时任务](docs/guides/commands.md)。

![多项目模式下按四列两行排布的八个项目，各自展示独立的英文智能体对话](docs/assets/screenshots/multi-project.png)

*多项目模式：Atlas Web、Orbit API、Studio UI、Beacon Docs、Pulse Analytics、Horizon Mobile、Nimbus Infra 与 Meadow Notes 各自独立运行智能体对话。*

<p>
  <img src="docs/assets/screenshots/mobile.png" alt="手机端 Mew 界面，展示 Atlas Web 发布计划与底部工具栏" width="280">
  <img src="docs/assets/screenshots/mobile-agent.png" alt="手机端 Mew 界面，展示围绕 Atlas Web 发布清单的智能体对话" width="280">
</p>

*移动端视口截图：通过底栏在发布计划与智能体对话之间切换。（[截图详情](docs/guides/overview.md#capture-details)）*

<a id="get-started"></a>

## 快速开始

支持 **Linux、macOS、Windows（WSL 2 或原生 x64）、Android Termux 以及 Docker / Podman**。预构建安装器与容器镜像均来自同一 `v<version>` GitHub Release，无需预先安装 npm 或 Git（[发布状态](.mew/docs/operations/cli-release.md)）。

| 安装方式 | 适用环境 | 命令 / 入口 |
| --- | --- | --- |
| 1. curl | Linux、macOS 或 WSL 2 Ubuntu | 下方 `install.sh` 一键命令 |
| 2. PowerShell | Windows 10 1809+ / 11（64 位原生 x64） | [PowerShell 一键安装](docs/guides/getting-started-en.md#install-with-powershell-windows-x64-preview) |
| 3. Termux | Android Termux | `curl -fsSL https://github.com/s-saens/mew/releases/latest/download/install-termux.sh \| bash` |
| 4. 容器 | Docker Engine、Compose 或无根 Podman（`amd64`·`arm64`） | [容器部署](docs/deployment/container.md)（`ghcr.io/s-saens/mew:latest` / `compose.yaml`） |
| 5. 源码安装 | 具备[平台前置条件](docs/guides/getting-started-en.md#install-from-source)的宿主机 | 克隆仓库后运行 `./mew setup` |

### 一键安装（Linux / macOS / WSL 2）

```bash
curl -fsSL https://github.com/s-saens/mew/releases/latest/download/install.sh | bash
```

安装独立 Node 运行时与启动器，准备本地 Postgres（POSIX/WSL），在后台启动 Mew 并注册登录自启（systemd、launchd、WSL 任务计划程序或原生 Windows 任务计划程序），随后打开管理员初始化页面（通常为 `http://localhost:5000`）。运行后可在浏览器中通过 **菜单 → 更新 → 更新** 直接升级，失败时自动回滚（[详情](docs/guides/getting-started-en.md#install-with-curl-after-the-first-release)）。

### Docker / Podman

```bash
docker run -d --name mew -p 127.0.0.1:5000:5000 -v mew_data:/data -v "$PWD:/workspace" ghcr.io/s-saens/mew:latest
```

全新 `/data` 卷首次启动后，请通过 `docker logs mew` 获取一次性管理员初始化链接。Compose + PostgreSQL 16、Podman、非 root UID/GID 映射及镜像更新请参阅[容器部署](docs/deployment/container.md)。

### 源码安装

先按平台完成 [Windows / WSL 2](docs/guides/getting-started-en.md#windows-wsl-2)、[macOS](docs/guides/getting-started-en.md#macos) 或 [Linux](docs/guides/getting-started-en.md#linux) 前置条件，再执行：

```bash
git clone https://github.com/s-saens/mew.git
cd mew
./mew setup
```

安装依赖、交互配置、构建并启动 Mew。通过初始化链接创建管理员账号（或登录已有账号）后，在顶部项目选择器中点击 **添加项目** 选择工作目录（[入门指引](docs/guides/first-steps.md)）。

- **Windows 原生（无需 WSL）：** x64 PowerShell 安装器内置 Node.js，将 `mew` 与 `mew-ide` 加入用户 `Path`，支持后台守护进程与登录自启（`mew status`、`mew stop`、`mew disable-autostart`、`mew remove` 或 `mew-ide ...`），以及界面一键更新（[PowerShell 指南](docs/guides/getting-started-en.md#install-with-powershell-windows-x64-preview)）。
- **Windows EXE 安装向导（待发布）：** 单文件 x64 向导已在源码中实现，首个签名 EXE 与纯净 Windows 验收尚未完成（[发布状态](.mew/docs/operations/cli-release.md#windows-installation-wizard)）。

<a id="open-it-from-another-device"></a>

## 从其他设备访问

[Mewlink](https://link.mew.run) 负责设备注册与连接建立，无需自有域名或路由器端口转发；工作区数据直接在宿主机与浏览器之间传输。

首次创建管理员后，Mew 会先打开 **智能体设置**（**菜单 → 智能体设置**），随后展示远程访问选项（**Mewlink**、**Tailscale**、**Cloudflare Tunnel**，后续可通过 **菜单 → Mewlink** 重新打开）。仅在本地使用时不需要任何远程服务账号。

1. 在宿主机以所有者身份登录，打开 **菜单 → Mewlink → 注册设备**。
2. 访问注册链接，登录 Mewlink 并设置用户名与设备名称。
3. 在另一台设备打开显示的设备地址（例如 `https://link.mew.run/you/laptop`），使用宿主机的**本地 mew 邮箱和密码**登录（访问端设备无需 Mewlink 账号）。

- 已注册设备可在 `https://link.mew.run/you` 查看（仅账号所有者可见）。
- 使用条件：宿主机需保持唤醒、联网并运行 mew。拦截直连的网络可能会阻止访问；Mewlink 注册与本地 mew 登录相互独立。

[远程访问与替代方案](docs/guides/getting-started-en.md#remote-access) · [连接验证范围](.mew/docs/development/remote-access.md#verification-and-remaining-gates)

## 文档导航

| 主题 | 入口 |
| --- | --- |
| 打开目录、编辑文档、审阅变更 | [入门指引](docs/guides/first-steps.md) |
| 日常功能操作 | [用户指南](docs/guides/MOC.md) |
| 账号、外观、搜索、智能体、技能与 MCP | [配置](docs/configuration/MOC.md) |
| 服务器部署、HTTPS、更新与恢复 | [部署](docs/deployment/_deployment.md) · [运维](docs/operations/MOC.md) |
| 架构、实现契约与验证 | [开发文档](.mew/docs/development/MOC.md) |
| 功能规格、工作记录、调研与历史 | [项目知识库](.mew/docs/AGENT.md) |

详细文档统一以英文维护（为兼容既有链接保留了早期多语言指南路径）。本 README 提供 [English](README.md)、[한국어](README.ko.md)、[日本語](README.ja.md) 与 **简体中文** 版本。

## 安全机制

- **身份认证** — 加盐哈希存储密码，登录尝试限流，修改密码后自动使既有密码会话失效。
- **权限控制** — 服务端强制执行文件与功能权限，权限变更时即时复核活动连接。
- **传输与隔离** — 对状态变更请求与 WebSocket 执行 Origin 校验；原始文件视图采用沙箱或独立源隔离。
- **账号数据保护** — 工作区文件 API 禁止访问服务端账号数据；已保存的 GitHub 令牌加密存储，并在删除账号时清除。

终端与智能体访问沿用服务器操作系统用户权限，请妥善保管所有者凭据。（[安全说明](docs/operations/security.md) · [升级已有安装](docs/configuration/accounts.md#upgrading-an-existing-installation)）

## 开发

Mew 为独立项目，自主维护 [AGENTS.md](AGENTS.md)、[文档规范](.mew/docs/README.md) 与 [决策记录](.mew/docs/decisions/_decisions.md)。修改代码前请先阅读[开发环境配置](docs/development/getting-started.md)；智能体请从 [.mew/docs/AGENT.md](.mew/docs/AGENT.md) 入口开始并遵循[仓库执行规则](.mew/docs/development/getting-started.md#execution-and-verification)。

```bash
npm ci
npm run dev     # 本地私有开发界面，端口 4999
npx tsc -b      # 类型检查
npm test
npm run lint
npm run check:docs
```

- **直接提供 `dist/`** — 服务器直接托管 `dist/`，执行构建会立即更新运行中实例所提供的前端资源。
- **构建与部署选项**（[规则](docs/guides/project-setup.md#build-verification)） — 单条消息的构建/部署选项优先于先前保存的规则：**开启构建**会执行 `npm run build`（失败时修复并复检）；**关闭构建**则跳过构建；**开启部署**会在验证通过后授权执行该任务文档化的部署。未指定选项的请求保持默认必选构建，且不授权自动部署。
- **服务器生命周期** — 上述选项均不授权运行启动器，也不授权启动、停止或重启服务器；此类操作需单独明确提出。

<a id="license"></a>

## 许可证

[Mew Source Available License 1.0](LICENSE) — 附带商业限制的源码可用（Source-available）许可证：

- **允许范围** — 允许个人及企业内部使用，包括付费工作与私有修改。你保留对自己文档、代码及其他产出的全部权利。
- **限制范围** — 出售 Mew 或修改版本，或将其作为付费托管服务 / SaaS 提供，须另行取得商业许可（改名或打包均不免除此限制）。
- **权利归属与既有授权** — 项目所有者保留其拥有或获授权许可代码的商业权利；第三方许可证及早期 MIT 发行版已授予的权利继续有效。

[许可证决策记录](.mew/docs/decisions/0053-source-available-license.md) · [贡献要求](docs/development/contributing.md)
