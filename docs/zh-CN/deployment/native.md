---
updated: "2026-12-01"
title: "原生服务器部署"
description: "涵盖 s-saens/mew 源码服务器安装、旧克隆仓库远程地址变更、发布前 CLI 执行路径、专用用户、HTTPS 与 systemd 运维，以及通过汉堡菜单进行 Mewlink 注册与本地认证 P2P 访问。同时说明保留式更新终端、托管智能体更新路径、备份、缺失 node-pty 原生模块恢复、子路径与应用容器部署限制，以及托管浏览器依赖准备、智能体必选构建验证与由用户主导的服务器生命周期操作。"
상위파일:
  - "../../../.mew/docs/_docs.md"
  - "_deployment.md"
---
[安装与运行](../guides/getting-started.md)

关于预构建 CLI 执行路径及首次公开发布，请遵循 [CLI 分发契约](../../../.mew/docs/development/cli-distribution.md)与[发布流程](../../../.mew/docs/operations/cli-release.md)。下文说明适用于基于既有克隆仓库的安装与服务器运维。由于预构建 CLI 从应用缓存目录运行，切勿原样照搬本文中的 `./mew update` 或 systemd 单元配置。

<a id="deployment-paths-and-prerequisites"></a>

## 部署路径与前置条件

Mew 同时支持**原生安装**（Linux、macOS、WSL 2 或 Windows）与**容器部署**（通过 `ghcr.io/s-saens/mew` 与 [`compose.yaml`](../../../compose.yaml) 在 Docker 和 Podman 中运行）。容器部署请参阅[容器部署](container.md)。在个人计算机上，使用预构建安装器（`install.sh` / `install.ps1`）或 `./mew setup` 即可；在原生 Linux 服务器上，请按以下步骤使用专用操作系统用户、本地回环绑定、HTTPS 代理（或隧道）及进程管理器。

| 场景 | 推荐方案 |
| --- | --- |
| 个人电脑单人使用 | 预构建安装器（`install.sh` / `install.ps1`）或原生 `./mew setup` |
| 在自有设备（含手机）间远程访问 | 原生或容器安装 + Mewlink、Tailscale 或 HTTPS 隧道 |
| 小型可信团队服务器 | [容器部署](container.md)（`compose.yaml`）或原生 `127.0.0.1` + HTTPS 反向代理 + systemd |
| 面向公众或多租户服务 | 不支持——权限模型与终端功能不适用于此类场景 |

本应用默认部署在**独立主机名的根路径（`/`）**。由于客户端将 `/api` 与 WebSocket 路径作为绝对路径访问，不支持部署在 `/mew` 等子路径下。

> **容器部署：** 基于 [`Dockerfile`](../../../Dockerfile) 与 [`compose.yaml`](../../../compose.yaml) 的官方多架构 OCI 部署（`linux/amd64`、`linux/arm64`，搭配分离式 PostgreSQL 16）请参阅[容器部署](container.md)。在原生开发环境中，运行 `npm run db:up` 仍仅启动 `compose.yaml` 中的 `postgres` 服务。

<a id="server-deployment-native"></a>

## 服务器部署（原生）

以下示例在 Linux 服务器上以名为 `mew` 的专用非管理员账号运行服务。请根据实际环境调整账号名、路径与域名。**在 `config.env` 中必须使用绝对路径，而非 `~` 或 `$HOME`。** 该配置文件并非 Shell 脚本，不会展开路径变量。

<a id="1-prepare-the-server-and-file-paths"></a>

## 1. 准备服务器与文件路径

推荐使用 Node 24（最低要求 Node 22.18）。由于需要在本地编译 `node-pty` 并借助 tmux 提供终端能力，系统必须安装 `git`、C/C++ 编译工具、`python3` 与 `tmux`。

```bash
# Debian/Ubuntu 예시 — root가 아닌 mew 사용자로 서비스를 운영한다.
sudo apt install git build-essential python3 tmux
sudo adduser --disabled-password --gecos "" mew   # 아직 없다면 한 번만

sudo -iu mew
git clone https://github.com/s-saens/mew.git ~/apps/mew
install -d -m 700 ~/workspace ~/.config/mew ~/.local/share/mew

cat > ~/.config/mew/config.env <<'EOF'
MEW_WORKSPACE=/home/mew/workspace
MEW_DATA_DIR=/home/mew/.local/share/mew
MEW_TEAM_PORT=5000
MEW_BIND=127.0.0.1
EOF
chmod 600 ~/.config/mew/config.env

cd ~/apps/mew
./mew setup
```

日常安装和启动 Mew 无需宿主机 Chrome 或虚拟显示器。需要运行 UI 测试的贡献者可单独[准备 Chromium](../../../.mew/docs/development/browser-dependencies.md)。

如果配置文件已存在，`setup` 不会重复询问工作区目录与端口。安装流程会自动安装依赖、构建应用并启动服务器。

`MEW_WORKSPACE` 中仅存放允许 Mew 读写的项目。不要把整个主目录、服务器配置或其他服务的数据等不应暴露给 `mew` 用户的路径纳入其中。配置文件与数据目录必须归运行 Mew 的操作系统用户所有。

如需使用 Mewlink 远程访问，请先由本地所有者修改临时密码，再在 **Mewlink → 远程访问** 下一次性注册宿主机 A。`./mew setup` 中的远程访问选项或 `./mew remote-access account` 会引导完成该流程。中心服务的 HTTPS 与 OAuth 配置请遵循中心服务运维文档（私有文档 `mew-link/docs/operations/remote-central.md`）。宿主机 A 的 HTTP 端口保持仅绑定本地回环，通过出站 WSS 连接中心服务，并经由 WebRTC 在宿主机 A 与浏览器之间直接传输工作区数据。详见[实现契约](../../../.mew/docs/development/remote-access.md)。访问者打开设备地址时无需登录中心服务，直接使用本地 Mew 邮箱与密码登录即可。中心账号仅用于设备注册与管理。应用新版认证流程时，需重新部署中心服务并更新本地安装；外网环境下的实测验证另行开展。

<a id="2-connect-an-https-proxy-or-tunnel"></a>

## 2. 接入 HTTPS 代理或隧道

保持 `MEW_BIND=127.0.0.1`，不要将服务端口直接暴露给外部网络。请在前端部署负责终结 HTTPS 的反向代理或隧道。代理配置须同时满足以下全部要求：

- 将公网域名的请求转发至 `http://127.0.0.1:5000`，不要增删路径前缀或分段。
- 保留原始 `Host` 请求头，并对 HTTPS 请求传递 `X-Forwarded-Proto: https`。这是签发带 `Secure` 属性的登录 Cookie 以及确保 CSRF Origin 校验正常工作的必要条件。
- 在所有路径上透传 WebSocket 升级请求。协作、在线状态、终端、智能体、数据库以及项目应用预览均依赖 WebSocket。
- 不要在代理层长期缓存 `index.html` 或 `/api` 响应。静态 `/assets` 资源的缓存由应用自身管理。

接入代理或隧道后，请在实际域名上按以下顺序逐项检查：

1. 访问 `https://<도메인>/api/auth/me`，确认返回 JSON 响应。
2. 通过浏览器登录后，确认首先进入临时密码修改页面。
3. 在另一个浏览器窗口中打开同一文档，确认实时协作连接正常且自动保存生效。
4. 确认管理员或所有者账号可以正常打开终端。由于终端提供实际 Shell 访问权限，仅使用测试账号执行此项检查。

开发服务器 `npm run dev`（端口 4999）会暴露 HMR 与源码映射（Source Map），切勿通过隧道、代理或防火墙将其对外开放。

<a id="3-keep-running-after-reboot-systemd"></a>

## 3. 重启后保持运行（systemd）

`./mew start` 会在独立的操作系统会话中启动服务器。即使调用终端关闭（包括通过命令按钮执行 `./mew restart` 后），服务器仍会继续运行。但这种个人启动方式不会在系统重启后自动拉起。每台服务器上请只使用一种进程管理器。若采用下方的 systemd 方案，请勿与 `./mew start|stop|restart|update` 混用，启动、停止与重启统一通过 `systemctl` 操作。

先停止由 `./mew setup` 启动的进程，再根据实际用户、路径及 Node 路径创建服务单元文件。可通过 `command -v node` 查看 Node 的绝对路径。

```ini
# /etc/systemd/system/mew.service
[Unit]
Description=mew workspace editor
After=network.target

[Service]
Type=simple
User=mew
Group=mew
WorkingDirectory=/home/mew/apps/mew
Environment=HOME=/home/mew
Environment=PATH=/usr/local/bin:/usr/bin:/bin
UMask=0077
ExecStart=/usr/bin/node --max-semi-space-size=4 server/start.mjs
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
```

```bash
# As the mew user, stop the background process started by setup.
cd ~/apps/mew && ./mew stop
exit

# 관리자로 돌아와 unit 반영과 시작
sudo systemctl daemon-reload
sudo systemctl enable --now mew
sudo systemctl status mew
journalctl -u mew -f
```

如果 Node 或智能体 CLI 是通过 `nvm`、`mise` 等工具安装在用户专属目录下，也须将这些绝对路径加入 systemd 的 `PATH`。systemd 不会读取登录 Shell 的初始化文件。

<br/>

<a id="4-updates-backups-and-failure-checks"></a>

## 4. 更新、备份与故障排查

如果原安装来自旧仓库 `liiiiv-life/mew`，请在 GitHub 仓库所有权转移完成后先执行[远程 URL 变更](../../../.mew/docs/operations/repository-maintenance.md#transferring-github-ownership)。Git 安装方式会检查克隆仓库配置的 `origin/main`。通过安装器部署的实例，请参阅[运行与更新](../guides/getting-started.md#running-and-updating)。

通过 `./mew start` 运行的个人安装，可在顶部菜单中点击 **更新** 检查 `origin/main` 是否有新提交。若检测到新提交，系统会在专用 tmux 会话中执行 `./mew update`。点击对应条目的终端图标可查看执行输出；待拉取、依赖安装、构建与重启全部完成后，点击 **刷新** 图标即可加载新界面。由于更新采用 `git pull --ff-only`，当本地分支出现分叉或与工作文件冲突时，操作会直接失败而不自动合并，从而保留工作树现场。如果依赖安装或构建失败，服务器不会重启，更新界面会保留失败状态与可折叠的执行日志。即便拉取已成功且 Git 提交已处于最新状态，失败的任务仍可通过 **重试** 重新运行完整流程。被中断的 tmux 任务会被标记为失败，启动等待阶段最多提供 30 秒的执行宽限期。更新期间重新打开页面后，仍可继续跟踪进度。tmux 会直接启动任务命令而不加载登录 Shell 初始化文件，并在任务结束后保留会话以便排查输出。如果重启期间浏览器断开连接，重新连接 Mew 后打开同一会话即可。由 systemd 等外部进程管理器启动的服务器无法通过该按钮自动重启，界面会提示需要手动更新。会话行为的详细契约请参阅[应用更新与运维入口](../../../.mew/docs/features/appearance-accounts-operations/application-updates-and-operations.md)。

每次部署前，务必记录当前提交哈希与数据备份位置。即便删除应用克隆目录，以下状态依然存在；一旦丢失，账号、会话、访客规则与界面记录都将无法恢复。

| 目标 | 默认位置 | 备份原因 |
| --- | --- | --- |
| 配置文件与外部服务凭据 | `~/.config/mew/config.env` | 用于恢复工作区、端口、数据库连接等配置 |
| Mew 应用数据 | `~/.local/share/mew/` 或 `MEW_DATA_DIR` | 账号、会话、访客规则等服务端数据 |
| 工作文件 | `MEW_WORKSPACE` | Mew 实际编辑的文件——需单独评估仅靠 Git 备份是否足够 |
| `/db` 数据 | `DATABASE_URL` 指向的 Postgres | 不包含在应用数据目录内 |

配置文件与应用数据包含密钥和密码哈希，仅应纳入加密备份，切勿复制到 Git 仓库或共享目录中。账号、会话与访客规则并非可删除后重新生成的缓存，必须妥善保留。

在 systemd 运维模式下，请按以下步骤更新。由于构建会直接覆盖 `dist/`，如果服务器上有在线用户，请先通知短暂的更新维护窗口，并一次性完成全部步骤。

```bash
# mew 사용자에서 빌드한다.
sudo -iu mew
cd ~/apps/mew
git status                 # 작업 트리가 깨끗한지 먼저 확인
git pull --ff-only
npm ci --no-audit --no-fund
npm test                   # 권장: 새 버전 검증
npm run build
exit

# 관리자로 돌아와 새 빌드를 재시작한다.
sudo systemctl restart mew
sudo systemctl status mew
```

如遇异常，请先运行 `journalctl -u mew -n 100 --no-pager` 查看服务器日志；通过 `./mew` 运行的个人安装可使用 `./mew status` 与 `./mew logs`。需要回滚时，将应用克隆目录切回上一个已知正常的提交，再按上述流程重新安装依赖、构建并重启。切勿通过删除或覆盖工作区或 `MEW_DATA_DIR` 来回滚。

<a id="missing-node-pty-native-module"></a>

### 缺失 `node-pty` 原生模块

如果服务器日志在 `✓ built` 之后出现 `Failed to load native module: pty.node`，说明前端构建已完成，但服务端缺少原生依赖模块。请使用运行该服务器的同一 Node 版本与操作系统用户，在应用克隆目录中执行以下修复与验证命令。Linux 环境需具备 C/C++ 编译工具和 `python3`，切勿在跳过安装脚本的模式下安装依赖。

```bash
npm rebuild node-pty --foreground-scripts
node -e 'require("node-pty"); console.log("node-pty loaded")'
```

上述命令仅修复依赖，不会修改 `dist/`，也不会改变服务器运行状态。确认模块成功加载后，个人安装由用户运行 `./mew start`，systemd 安装则执行对应的服务启动命令。若浏览器端构建已成功，此修复过程无需重新构建前端。

<a id="app-update-api"></a>

## 应用更新 API

| 路由 | 角色 | 功能 |
| --- | --- | --- |
| `GET /api/mew-update/status` | 管理员·所有者 | 查询运行中应用的更新状态。Git 安装返回提交哈希、领先/落后计数与源码更新任务状态；版本化安装返回安装渠道、版本号及可用时的安装器指引。附加 `?refresh=1` 可刷新远程元数据。 |
| `POST /api/mew-actions/update/run` | 管理员·所有者 | 仅在通过内置 `./mew start` 启动器运行的服务器上，于保留式 tmux 会话中执行固定更新命令 |

<a id="unified-updates-for-installed-dependencies-and-agents"></a>

### 已安装依赖与智能体的统一更新

- 管理员或所有者进入应用时，系统会查询已安装项的当前版本与最新版本。如有可用更新，Mewcat 会报告数量与代表项，点击 **查看更新** 即可打开统一更新界面。在该界面点击 **重新检查** 可重新执行远程版本查询，同一服务器上的并发查询会自动合并。
- 更新列表涵盖当前安装的 Mew 提交或发行版本、已安装的独立智能体 CLI 以及 Mew 相关系统工具。应用自身的 npm 依赖（包括开发依赖、可选依赖与传递依赖）、内置 ACP 适配器、内部 `@mew/*` 包以及未安装项均不纳入单独的最新版本检查、通知与更新范围。
- 各来源的最新版本查询方式如下：npm 包查询官方仓库的 `latest` 标签；Hermes 查询 PyPI；Cursor 读取官方安装脚本中的版本号；Antigravity 查询官方 ACP Registry；Prime 查询其官方安装脚本所用分发仓库的 stable 渠道（并沿用官方更新器的 `PRIME_AGENT_DOWNLOAD_BASE_URL`、`PRIME_AGENT_RELEASE_CHANNEL` 与 `PRIME_AGENT_VERSION` 配置）；Rust 查询 stable 渠道；uv 查询官方 GitHub Releases；Node 显示最新 LTS 版本。对于 apt 工具，系统基于宿主机当前的本地软件包列表比对已安装版本与候选版本，不会主动刷新软件源列表。
- 每个条目均展示当前版本、最新版本以及 **更新** 按钮。具备 `terminal` 权限且已创建会话时，点击旁边的终端图标即可在与命令按钮相同的弹窗中查看输出；关闭弹窗后任务与会话仍会保留。只有确认了安装方式与自动更新命令的条目才允许执行更新。无法自动更新的条目（例如由外部安装管理器托管的 Node、需要管理员权限的 apt 包、非 npm 安装的 Codex CLI 以及锁定版本的 Antigravity ACP）会显示具体原因。查询失败或版本未知的条目不会被视为「已是最新」。
- 运行时选择器在进行单项更新时复用上述会话机制。由 Mew 托管的 npm 运行时会在原安装前缀内更新；OpenClaw 会在保持安装前缀的同时选用兼容的 Node 执行 npm；标准 Unix 环境下安装的 Cursor 通过公开的 Cursor 安装器更新，既有的外部 Cursor 安装则调用其 CLI 更新器；仅当可执行文件归 uv 所有时，Hermes 才通过 uv 更新。
- Mew 更新会使用 `npm ci --no-audit --no-fund` 安装对应提交中 `package-lock.json` 锁定的应用依赖集。界面与 API 均不支持单独或批量将应用依赖升级至最新版本，同时会拒绝使用旧版 `npm:*` ID 的请求。独立 CLI 更新不会修改应用的依赖清单或锁文件，也不保证与 Mew 集成的兼容性。如需升级应用依赖，开发者应在独立工作区中一并修改相关包，通过类型检查、测试与构建验证后，再将代码与锁文件共同合入。根据[执行规则](../../../.mew/docs/development/getting-started.md)，智能体在实现变更后必须执行构建，且禁止执行部署与服务器生命周期操作。
- 独立智能体仅支持**单项更新**，不包含在批量勾选范围内，API 也会拒绝包含智能体的多条目批量更新请求。若检测到有进程正在使用所选安装目录，请先审阅其标签与 PID：取消可保持这些进程继续运行，点击红色对勾则会先停止这些进程再继续更新。若期间出现新进程，须重新审阅更新后的列表。Mew 在执行前会再次复检，但外部 CLI 仍可能在复检之后启动。详见[智能体进程审阅契约](../../../.mew/docs/features/appearance-accounts-operations/application-updates-and-operations.md#agent-process-review)。
- **全部更新**仅在单个 tmux 会话中按顺序执行可运行的系统工具更新，列表中每一行均打开该同一会话。某一项失败后仍会继续处理剩余条目，并记录每项的等待中、运行中、已完成或失败状态及错误信息；关闭窗口后任务继续在后台执行。队列、单项结果与会话关联保存在 `dependency-update-job.json` 中，并由独立工作进程执行，因此在 Mew 服务器停止或重启后仍可恢复。如果工作进程已终止，剩余处于等待中与运行中的条目将被标记为失败。单项更新为每个条目使用独立会话，对同一目标再次运行时会替换上一次已完成的会话。
- 如果批量选择中包含 Mew，既有 Mew 更新流程会在所有依赖更新成功后最后触发；只要有任意依赖更新失败，Mew 重启即会延后。Mew 沿用既有的主分支与进程管理器限制，不会自动合并 Git 冲突。关闭整个应用页面后，服务器端的依赖更新任务仍会继续执行，但客户端预定的后续 Mew 更新触发会被取消。
- API 按已注册的条目 ID 选择更新目标，并重新核验已安装项及版本。智能体进程审阅会将用户确认绑定至服务端针对此次更新查出的进程结果。同一服务器上同时仅允许运行一个统一更新任务，且不能与 Mew 构建、重启或更新任务并发启动。

| 路由 | 角色 | 功能 |
| --- | --- | --- |
| `GET /api/updates/status` | 管理员·所有者 | 查询已安装项、版本、可执行状态及最近一次任务状态；附加 `?refresh=1` 可重新查询远程源 |
| `POST /api/updates/run` | 管理员·所有者 | 提交 `{ ids: string[] }`。单项智能体更新可能返回 HTTP 409，附带 `code: "runtime_processes_running"`、进程列表及确认令牌；用户确认后将同一 ID 连同令牌放入 `processConfirmation` 重新提交。任务启动后返回其状态 |

<a id="runtime-for-updates-launched-from-the-ui"></a>

### 界面触发更新的运行时环境

从界面触发的更新会使用当前运行中服务器的 Node 绝对路径。任务脚本通过 Bash 启动，依赖安装、构建所用的 PATH 以及服务器重启（`MEW_NODE`）均锁定至同一 Node。这可以避免因 tmux 环境中使用了其他 Node 版本或 `mew` 缺少可执行权限位而导致的启动失败。失败原因、阶段与重试状态会保留在更新界面上，既有的主分支与进程管理器边界也保持不变。
