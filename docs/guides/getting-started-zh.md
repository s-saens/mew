---
title: "mew 入门与安装指南"
updated: "2026-12-01"
description: "涵盖 WSL/Linux/macOS curl 安装器、Windows 原生 PowerShell 安装器、Termux 安装器、源码安装以及界面自动更新，并包含平台前置条件、数据保留、初始配置、远程访问与 Mewlink 双重身份验证。"
---

# mew 入门与安装指南

[English](getting-started-en.md) · [한국어](../ko/guides/getting-started.md) · [日本語](../ja/guides/getting-started.md) · **简体中文**

mew 让你可以在浏览器中直接打开电脑或服务器上的文件夹，支持编辑 Markdown 与代码、运行终端和 AI 智能体、审阅 Git 变更以及协同编辑文档，也可以在手机上使用。

[基本用法](#first-steps) · [远程访问](#remote-access) · [运行与更新](#running-and-updating) · [文档](#documentation)

<a id="run-with-one-command-after-the-first-release"></a>
<a id="quick-start"></a>

## 快速开始

选择以下任一安装方式：

| 方式 | 前置条件 | 前往步骤 |
| --- | --- | --- |
| 1. curl（Linux / macOS / WSL 2） | Bash、curl 以及现有的 Linux、macOS 或 WSL 2 Ubuntu 终端 | [运行 Shell 安装器](#install-with-curl-after-the-first-release) |
| 2. PowerShell（Windows 原生 x64） | Windows 10 1809+ 或 Windows 11 上的 64 位 PowerShell | [运行 PowerShell 安装器](#install-with-powershell-windows-x64-preview) |
| 3. Termux（Android） | 已安装 curl 的 Termux | [运行 Termux 安装器](#termux-on-android) |
| 4. Docker / Podman（Linux amd64·arm64） | Docker Engine、Docker Compose 或无根 Podman | [使用容器运行](#run-with-docker-or-podman) |
| 5. 源码安装 | Git 以及对应平台的构建依赖 | [克隆并运行初始化](#install-from-source) |

**预构建安装器与容器镜像均从同一个统一的 `v<version>` GitHub Release 发布，无需事先安装 npm 或 Git。**[发布状态](../../.mew/docs/operations/cli-release.md)。

<a id="run-with-docker-or-podman"></a>

### 使用 Docker 或 Podman 运行

通过 [`compose.yaml`](../../compose.yaml) 启动 Mew 与独立的 PostgreSQL 16：

```bash
curl -fsSLO https://raw.githubusercontent.com/s-saens/mew/main/compose.yaml
mkdir -p ./workspace
docker compose up -d
docker compose logs mew
```

也可以不带 PostgreSQL 独立运行：

```bash
docker run -d --name mew -p 127.0.0.1:5000:5000 -v mew_data:/data -v "$PWD:/workspace" ghcr.io/s-saens/mew:latest
docker logs mew
```

使用全新的 `/data` 数据卷首次启动后，打开日志中打印的 `#setup=` 链接创建管理员账户。更新容器请运行 `docker compose pull && docker compose up -d`。完整的 Docker、Podman、数据卷权限与安全说明见[容器部署](../zh-CN/deployment/container.md)。

<a id="install-with-powershell-windows-x64-preview"></a>

### 使用 PowerShell 安装（Windows x64 预览版）

在 Windows 10 1809 及以上版本或 Windows 11 上，于项目文件夹中打开 64 位 PowerShell。该安装器自带私有 Node.js 运行时与独立 CLI 启动器。运行以下命令：

```powershell
& ([scriptblock]::Create((Invoke-RestMethod -UseBasicParsing 'https://github.com/s-saens/mew/releases/latest/download/install.ps1')))
```

安装器可在 Windows 自带的 PowerShell 5.1 和 PowerShell 7 中运行。v0.1.13 及更早的安装器在 Windows PowerShell 5.1 中完成安装后会因 `Split-Path` `AmbiguousParameterSet` 错误而停止；重新运行上面的命令即可完成设置。

脚本会自动选择包含所需 Windows 资产的最新稳定版 `v<version>`，安装至 `%LOCALAPPDATA%\mew-bootstrap`，生成 `mew.cmd` 与 `mew-ide.cmd`（不会覆盖不相关的既有 `mew.cmd`），并将 `%LOCALAPPDATA%\mew-bootstrap` 添加到 Windows 用户 `Path` 及当前 PowerShell 会话（如需跳过，可加 `-NoModifyPath` 或设置 `MEW_NO_MODIFY_PATH=1`），随后在后台启动 Mew、注册当前用户的 Windows 登录自启任务，并在浏览器中打开 Mew。账户与对话数据默认保存在 `%LOCALAPPDATA%\mew\data`。

可在 PowerShell 或命令提示符中通过 `mew`（或 `mew-ide`）管理后台实例：

```powershell
mew                    # List available commands (also: mew-ide)
mew start              # Reopen or start Mew
mew status             # Check status and URL
mew stop               # Stop Mew while preserving data
mew disable-autostart  # Remove the Windows login task
mew remove             # Completely remove Mew (use --keep-data to keep accounts/config; alias: mew uninstall)
```

如果跳过了 `Path` 注册，可直接调用 `& "$env:LOCALAPPDATA\mew-bootstrap\mew.cmd"`（或 `mew-ide.cmd`）。添加 `--foreground` 可在前台终端运行，添加 `--no-autostart` 可跳过登录自启注册。在初始安装命令末尾追加 `-InstallOnly` 可仅安装启动器与私有 Node.js 而暂不启动，追加 `-Version <version>` 可锁定指定发布版本。Windows 原生模式直接运行而无需 WSL；浏览器桌面流式传输仍属于 Linux/WSL 功能，文档数据库需通过 `DATABASE_URL` 连接已有 PostgreSQL 实例。[预览范围与发布状态](../../.mew/docs/development/windows-native.md#execution-updates-and-scheduling)。

<a id="install-with-curl-after-the-first-release"></a>

### 使用 curl 安装（首个发布版本之后）

打开现有的 **WSL 2 Ubuntu 终端**、Linux 终端或 macOS 终端并运行：

```bash
curl -fsSL https://github.com/s-saens/mew/releases/latest/download/install.sh | bash
```

脚本会自动解析最新的 GitHub 正式发布版本（`v<version>`，兼容回退旧版 `mew-cli-v<version>`），将经过校验和验证的私有 Node 运行时与配套独立 Mew 启动器下载至用户目录并启动 Mew。设置 `MEW_INSTALL_VERSION=<version>` 可指定安装版本。整个过程无需事先安装 npm、克隆仓库或手动编译 Mew。脚本还会自动完成默认配置、托管 Postgres 初始化、后台运行、浏览器管理员创建以及远程访问引导弹窗。准备浏览器环境时可能需要 sudo 或系统授权。

在 WSL 中，curl 会直接使用当前已打开的发行版与 Linux 用户。需确保已启用 Windows 互操作性，以便 Mew 打开 Windows 浏览器并注册当前用户的 Windows 登录任务；该任务会在登录 Windows 后启动同一个发行版，无需用户级 systemd。脚本不会创建新的 WSL 发行版。建议将项目保存在 Linux 文件系统中（例如 `~/mew-workspace`）。

原生 Linux 使用用户级 systemd 实现登录自启，macOS 使用用户级 LaunchAgent。适用上述相同的 Linux/macOS 系统版本与 CPU 架构要求。

便捷命令会安装到 `~/.local/bin/mew` 与 `~/.local/bin/mew-ide`（若存在不相关的既有 `mew` 命令，将保留并给出提示）。如果 `~/.local/bin` 尚未加入 `PATH`，安装器会自动将其写入 Shell 配置文件（`~/.zshrc`、`~/.bashrc`、`~/.profile` 或 fish 的 `conf.d/mew.fish`），设置 `MEW_NO_MODIFY_PATH=1` 可跳过此修改。重新打开终端（或按安装器提示 source 已更新的配置文件）后运行：

```bash
mew                    # List available commands (also: mew-ide)
mew start              # Reopen or start Mew
mew status             # Check status and URL
mew stop               # Stop Mew while preserving data
mew disable-autostart  # Remove Mew's login registration
mew remove             # Completely remove Mew (use --keep-data to keep accounts/config/DB; alias: mew uninstall)
```

`stop` 会保留账户与数据库数据。`disable-autostart` 会移除 Mew 的登录自启注册。`remove`（或 `uninstall`）在确认后会停止 Mew、取消登录自启，并移除 Mew 启动器、PATH 条目、私有 Node、运行时与 Mew 数据（`--keep-data` 保留账户、对话、配置与本地 Postgres；`--dry-run` 仅预览；`-y`/`--yes` 跳过确认提示；工作区文件夹永远不会被删除）。更新方式见[运行与更新](#running-and-updating)。

<a id="install-from-source"></a>

### 从源码安装

先按平台完成 [Windows / WSL 2](#windows-wsl-2)、[macOS](#macos) 或 [Linux](#linux) 的前置准备，再克隆仓库并构建 Mew：

```bash
git clone https://github.com/s-saens/mew.git
cd mew
./mew setup
```

此方式会在本地构建应用并交互式询问源码安装选项。以下各平台步骤与[完成初始化配置](#finish-setup)均适用于源码安装。

<a id="windows-wsl-2"></a>

### Windows（WSL 2）

单文件 Windows x64 安装向导已在源码中实现，但首个签名 EXE、运行时发布及纯净 Windows 验收尚未完成，目前暂无正式安装向导下载。发布后，该向导将自行准备运行环境、在必要的 Windows 重启后继续安装，并在浏览器中打开管理员账户创建页；同时会保留已有 WSL 环境，且不在 Windows 上安装 Rust 或编译工具链。[安装向导发布状态](../../.mew/docs/operations/cli-release.md#windows-installation-wizard)。在此之前，请按以下手动步骤操作。

在 WSL 2 的 Ubuntu 中运行 mew，再通过 Windows 浏览器打开。

**1. 安装 WSL 与 Ubuntu。** 以管理员身份打开 PowerShell 并运行：

```powershell
wsl --install -d Ubuntu
```

重启 Windows，从开始菜单打开 **Ubuntu**，并创建 Linux 用户名和密码（与 Windows 登录账户相互独立）。该命令要求 Windows 11 或 Windows 10 版本 2004（内部版本 19041）及以上。如安装失败，请参阅 [Microsoft WSL 安装指南](https://learn.microsoft.com/en-us/windows/wsl/install)。

如果已经安装了 Ubuntu，在 PowerShell 中运行 `wsl -l -v` 检查状态。如果版本显示为 `1`，请按列表中的发行版名称运行 `wsl --set-version Ubuntu 2`。

**2. 安装 mew。** 在 **Ubuntu** 中运行以下命令：

```bash
sudo apt update
sudo apt install -y git curl ca-certificates build-essential python3
mkdir -p ~/apps
cd ~/apps
git clone https://github.com/s-saens/mew.git
cd mew
./mew setup
```

如果系统提示通过 nvm 安装 Node，请选择同意。建议将代码仓库和项目保留在 Linux 文件系统中（如 `~/apps` 和 `~/mew-workspace`），以获得更佳的 Linux 工具性能。可用 `explorer.exe .` 在 Windows 文件资源管理器中打开当前目录。详见 [Microsoft WSL 文件存储指南](https://learn.microsoft.com/en-us/windows/wsl/setup/environment#file-storage)。

**3. 登录。** 完成下文的[初始化配置提示](#finish-setup)后，在 Edge、Chrome 或其他 Windows 浏览器中打开终端输出的地址。默认通常为 `http://localhost:5000`，[WSL 会自动转发来自 Windows 的 localhost 访问](https://learn.microsoft.com/en-us/windows/wsl/networking#accessing-linux-networking-apps-from-windows-localhost)。

### macOS

**1. 安装 Apple 命令行工具。** 打开终端并运行：

```bash
xcode-select --install
```

等待安装窗口完成；若已安装，可直接继续下一步。

**2. 安装 Homebrew 与必需工具。** 如果尚未安装 `brew`，运行 [Homebrew](https://brew.sh/) 提供的安装命令：

```bash
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
```

按安装程序输出的 **Next steps** 将 Homebrew 加入当前 Shell，然后运行：

```bash
brew install python
```

**3. 安装 mew。** 在同一个终端窗口中运行：

```bash
mkdir -p ~/apps
cd ~/apps
git clone https://github.com/s-saens/mew.git
cd mew
./mew setup
```

如果系统提示通过 nvm 安装 Node，请选择同意。完成下文的[初始化配置提示](#finish-setup)后，在浏览器中打开终端输出的地址。


### Linux

在 Debian 或 Ubuntu 上：

```bash
sudo apt update
sudo apt install -y git curl ca-certificates build-essential python3
mkdir -p ~/apps
cd ~/apps
git clone https://github.com/s-saens/mew.git
cd mew
./mew setup
```

在其他发行版上，请先安装对应的等效软件包，随后继续[完成初始化配置](#finish-setup)。如果服务器需要开机自启或接受远程连接，请参阅[部署指南](../zh-CN/deployment/native.md)。

<a id="termux-on-android"></a>

#### Android Termux

在原生 Termux 终端中，使用一条命令下载最新的统一 Mew 发布版本并完成初始化：

```bash
pkg install -y curl && curl -fsSL https://github.com/s-saens/mew/releases/latest/download/install-termux.sh | bash
```

安装器会自动查找最新的 `v<version>` 正式版本（或回退到旧版 `mew-termux-v*`），根据 `SHA256SUMS` 校验 `mew-source.tar.gz`，安装到 `~/.local/opt/mew-termux-<version>`，并复用既有配置与数据。安装完成后，也可以直接在 Mew 中通过 **菜单 → 更新 → 更新** 升级。全新安装默认使用 `~/mew-workspace` 作为工作区，并从 5000 端口起选择可用端口；若未配置外部 `DATABASE_URL`，会自动准备本地 PostgreSQL 数据库。本地认证接口就绪后，初始化程序会打印首个所有者链接，若 `termux-open-url` 可用则会自动在手机浏览器中打开。请妥善保管该链接，切勿外泄。

Termux 支持目前处于实验阶段，完整安装流程尚未经过全面验证。在 Termux 中直接运行源码安装时，如果缺少 Node LTS、npm、编译器、make 或 Python，脚本会提示通过 `pkg` 免 sudo 安装。官方 hc 构建不面向 Android，因此由 Mew 管理的 CLI 任务需要兼容的 hc 安装。若因 Termux 库版本不匹配导致 Node 无法启动，请先运行 `pkg update` 和 `pkg upgrade` 更新已安装的 Termux 软件包，再用 `node --version` 确认正常后重试。

安装完成后，可在任意目录运行 `mew`（或 `mew-ide`）查看可用命令，运行 `mew start` 启动服务器。安装器会将这两个命令放入 Termux 的 `$PREFIX/bin`（已位于 `PATH` 中）。如需在运行中的实例上替换过期或已泄露的初始化链接，请运行 `mew setup-link`。

如果初始化提示服务器进程已退出（旧版安装器会输出 `kill ESRCH`），请查看服务器日志中的最后一条启动错误。默认日志路径可通过以下命令查看：

```bash
tail -n 60 "$HOME/.local/state/mew/mew.log"
```

如果初始化输出了其他日志路径，请改查该路径。HTTP 就绪超时表示最后一次检测时进程仍在运行，但认证接口尚未返回预期响应；该检测通过后，初始化程序才会打印私有初始化链接。

如果最新报错包含 `Failed to load native module: pty.node`，请进入该报错路径中 `/node_modules/node-pty/` 之前的安装目录（日志中可能包含多个安装实例的记录）。在 npm 12 环境下，先在该目录中批准已安装版本的构建脚本：

```bash
npm approve-scripts node-pty
```

随后重新构建终端模块，并确认 Node 能够正常加载：

```bash
npm rebuild node-pty --foreground-scripts &&
  node -e "require('node-pty'); console.log('node-pty OK')"
```

如果重新构建失败，请检查输出中的第一条编译器或 `gyp` 错误。看到 `node-pty OK` 后，已完成构建的应用可在同一目录中通过 `bash ./mew start` 启动；在支持 `setup-link` 的版本上，运行 `bash ./mew setup-link` 即可重新打开管理员初始化。

升级到新版本请参阅[运行与更新](#running-and-updating)。服务端 Chrome 与 Playwright 功能在原生 Termux 上不可用。

<a id="finish-setup"></a>

### 完成初始化配置

使用 `./mew setup` 从源码安装时，请按提示输入以下内容：

- **工作区文件夹：** 存放各项目的上级目录。默认为 `~/mew-workspace`，其中的每个子文件夹都会成为一个项目。
- **端口：** 默认为 `5000`。若该端口被占用，初始化程序会自动选择邻近的可用端口。
- **Postgres 连接：** 可选，用于文档数据库表。可先跳过，日后再补充配置。

首个管理员账户将在初始化完成后于浏览器中创建，不再通过终端邮箱提示创建。

初始化程序会安装 npm 依赖、构建应用并启动服务器。请在可联网的交互式终端中运行。

源码安装会将选定的 Node 可执行文件路径保存为 `~/.config/mew/config.env` 中的 `MEW_NODE`。启动时会优先使用配置的 Node（若存在），其次查找当前激活的 nvm 环境中的兼容版本，最后查找 `PATH` 中的兼容版本。源码启动器会将该可执行文件所在目录置于 `PATH` 最前以供 npm 命令使用，并用该可执行文件运行服务器。移除该 Node 版本前请先更新 `MEW_NODE`。已有源码安装也可以在同一文件中指定 Node 的绝对路径。

全新安装后，打开终端输出的**私有初始化链接**，输入邮箱、设置密码并确认，Mew 会创建管理员账户并自动登录。已有安装则继续使用本地所有者账户。点击顶部 **+** 打开项目文件夹，再在文件浏览器中选择文件。[账户设置与恢复](../zh-CN/configuration/accounts.md#first-administrator)。

使用源码安装时，重启系统后请打开 Ubuntu 或终端，在安装目录中启动 Mew：

```bash
cd ~/apps/mew
./mew start
```

<a id="remote-access"></a>
<a id="connect-remotely"></a>

### 远程访问

可通过 Mewlink 从其他浏览器连接，也可以选择下方的 Tailscale 或 Cloudflare Tunnel。使用远程访问期间，宿主机必须保持唤醒、联网并运行 mew。使用代理方案时，请保持 `MEW_BIND=127.0.0.1`，并将 `5000` 替换为实际安装端口。

#### 1. Mewlink

1. 在本地 mew 中以所有者身份登录，如有临时恢复密码则先按要求修改。
2. 打开 **菜单 → Mewlink → 注册设备**。访问一次性注册链接，登录 Mewlink，并设置用户名与设备名称。
3. 待状态显示为在线后，复制固定访问地址 `https://link.mew.run/<username>/<device-name>`。
4. 在另一台电脑或手机上打开该地址。无需登录 Mewlink 即可直接建立连接并显示宿主机的 mew 登录页，输入**该电脑的本地 mew 邮箱和密码**即可登录。访问端浏览器无需注册；若已保存的本地会话仍有效，下次访问可直接沿用。

请使用本地所有者账户登录设备地址。如需向他人分享文件，请向对方提供[公开查看链接](../zh-CN/guides/collaboration.md#public-file-and-folder-links)。

为了保护你的 Mewlink 账户，可在 Mewlink 控制台的个人资料中找到 **2단계 인증**（双重身份验证）。你可以在受支持的浏览器上注册通行密钥（passkey），或在身份验证器应用中扫描二维码并输入 6 位验证码；两者可以同时注册，登录时任选其一即可。建议生成并妥善保存一次性恢复码，以防丢失认证设备后无法登录。下次登录时，在常规邮箱或第三方登录之后完成此步骤即可。修改这些安全设置需要近期登录验证。

宿主机必须保持运行并在线；拦截直连的网络会显示连接错误。运行 `./mew remote-access account` 可再次查看注册说明。运维人员请参阅中心服务配置文档（私有路径 `mew-link/docs/operations/remote-central.md`）。应用此认证变更需要同步更新本地 mew 并重新部署 Mewlink，公网实测另行验证。

如需免密登录，可在同一连接下先用所有者密码登录，再前往 **我的账户** 绑定已验证的 Mewlink 身份。[所有者身份绑定](../zh-CN/configuration/accounts.md#linking-mewlink-to-an-existing-email-account)。

#### 2. Tailscale

适合仅限个人设备访问的场景。无需购买域名，访问范围仅限于你的私有 Tailscale 网络（tailnet）。

1. 在 mew 宿主机及每台需要连接的设备上[安装 Tailscale](https://tailscale.com/download)，并在所有设备上登录同一个 tailnet。

2. 在 mew 宿主机上运行：

   ```bash
   tailscale serve --bg http://127.0.0.1:5000
   ```

   如提示启用 HTTPS，按输出的链接完成授权。在 Linux 上若遇到权限错误，请加 `sudo` 执行。在 WSL 2 环境下，先确认 `http://localhost:5000` 能在 Windows 浏览器中正常打开，然后在 **Windows** 上安装 Tailscale 并在 **PowerShell** 中运行此命令。

3. 在手机或其他电脑上连接 Tailscale 后，打开终端输出的 `https://<machine>.<tailnet>.ts.net` 地址并登录 mew。

详见官方 [Tailscale Serve 指南](https://tailscale.com/docs/features/tailscale-serve)与[命令参考](https://tailscale.com/docs/reference/tailscale-cli/serve)。

#### 3. Cloudflare Tunnel

适合需要稳定 HTTPS 地址、且不想在访问端安装 Tailscale 的场景。**此方案需要一个托管在 Cloudflare DNS 下的域名。**

1. 按照官方 [Cloudflare 域名注册指南](https://developers.cloudflare.com/registrar/get-started/register-domain/)购买域名，或[将已有域名添加到 Cloudflare](https://developers.cloudflare.com/fundamentals/manage-domains/add-site/) 并按说明配置域名服务器。
2. 按照官方 [Cloudflare Tunnel 配置指南](https://developers.cloudflare.com/tunnel/get-started/)创建隧道，并在 mew 宿主机上安装并运行 `cloudflared`。在 WSL 2 环境下，请在运行 mew 的同一个 Ubuntu 环境中运行 `cloudflared`。
3. 添加一条 **Published application** 路由，填写域名（例如 `mew.example.com`），并将服务地址设为 `http://127.0.0.1:5000`。路径保持留空，使 mew 挂载在根路径 `/`。
4. 保持 `cloudflared` 运行，随后在其他设备上打开 `https://mew.example.com` 并登录 mew。

此配置会创建一个公网 HTTPS 入口，mew 的账户权限控制依然有效。代理要求与连接检查见[安全说明](../zh-CN/operations/security.md)与[部署指南](../zh-CN/deployment/native.md#2-connect-an-https-proxy-or-tunnel)。

<a id="requirements-and-permissions"></a>

## 系统要求与权限

服务端运行在 Linux 或 macOS 上，Windows 使用 WSL 2。需要 Node 22.18+ 或 24+，推荐使用 Node 24。从源码安装需要 Python 以及 C/C++ 编译工具链用于编译 `node-pty`。在受支持的源码安装中，点击 herdr-core 旁的 **终端 → + → 安装** 可启用托管终端与 CLI 任务。Docker 仅作为 Postgres 的可选组件；目前不支持在容器中运行 mew 应用本身。

请妥善保管所有者登录凭据。终端与智能体以宿主机操作系统用户的权限运行；面向访客请仅分享只读文件或文件夹链接。[安全说明](../zh-CN/operations/security.md)。

<a id="first-steps"></a>
<a id="using-mew"></a>

## 使用 mew

通过私有初始化链接创建首个管理员账户，或使用已有账户登录；如有临时恢复密码，请按提示修改。

1. 点击顶部 **+** 打开工作文件夹。
2. 在左侧文件列表中选择 Markdown 或代码文件。
3. 按需从 Dock 打开终端、智能体或 Git 面板。

[界面导览](../zh-CN/guides/overview.md) · [首次使用指引](../zh-CN/guides/first-steps.md) · [用户指南](../zh-CN/guides/MOC.md)。

<a id="projects-files-and-search"></a>

### 项目、文件与搜索

点击顶部 **+** 打开文件夹，然后在左侧选择文件。`Ctrl+P` 按文件名快速查找，`Ctrl+Shift+F` 搜索文件内容。

[项目、文件与任务](../zh-CN/guides/projects.md) · [搜索与替换](../zh-CN/configuration/search.md) · [项目指令](../zh-CN/guides/project-setup.md)。

<a id="writing-code-and-media"></a>

### 文档、代码与媒体

在 **Hotview** 中直接编辑渲染后的 Markdown，在 **Plain** 中查看源码。文件内容自动保存。可在文件列表中打开代码、表格、附件、PDF 与媒体文件。

[编辑、保存与文件历史](../zh-CN/guides/editor.md)。

### Git

从 Dock 打开 **Git** 查看已变更文件与提交历史。点击文件可检查差异，并勾选需要提交的文件。

[Git 面板](../zh-CN/guides/projects.md#git-operations-panel)。

<a id="collaboration-and-sharing"></a>

### 协作与分享

在已登录设备间同步编辑，保留文档评论，并将文件或文件夹发布供公开查看或编辑。

[协作与分享](../zh-CN/guides/collaboration.md) · [安全说明](../zh-CN/operations/security.md)。

<a id="terminals-agents-and-automation"></a>

### 终端、智能体与自动化

从 Dock 打开终端或智能体。使用前请先安装并认证 AI 运行时。关于对话、命令按钮与定时任务，请参阅对应指南。

[终端与智能体](../zh-CN/guides/terminal-agents.md) · [运行时设置](../zh-CN/configuration/agent-runtimes.md) · [命令与定时任务](../zh-CN/guides/commands.md)。

<a id="browser-android-and-remote-desktop"></a>
<a id="browser"></a>

### 浏览器

在命令菜单的 **找到的服务器** 中打开正在运行的项目，它会在当前设备的新标签页中加载。

[项目应用标签页与登录](../zh-CN/guides/browser.md)。

<a id="databases"></a>

### 数据库

配置 Postgres 后，可在文档中输入 `/db` 插入数据库表格。该功能与 Markdown 表格相互独立；普通文档与代码编辑不需要数据库。

[数据库表格](../zh-CN/guides/database.md)。

<a id="layout-settings-and-accounts"></a>

### 布局、设置与账户

从 Dock 打开所需面板，拖动标签页自由排布布局；在手机上通过底部 Dock 切换面板。在 **设置** 中可管理主题、语言、字体、快捷键、Mewpet 与账户。

[分屏与移动端视图](../zh-CN/guides/editor.md) · [环境与账户配置](../zh-CN/configuration/MOC.md)。

<a id="running-and-updating"></a>

## 运行与更新

打开 **菜单 → 更新 → 重新检查**，将当前运行版本与对应安装方式的最新可用版本进行比对。若有新版本，可直接在 **更新** 对话框中点击 **更新**（支持 curl、PowerShell、Termux 以及内置源码安装）；Mew 会在切换前校验新版本，若新运行时启动失败则自动回滚。

| 安装方式 | 更新方法 |
| --- | --- |
| 克隆 Git 仓库并运行 `./mew setup` | 由内置启动器托管时，在 Mew 中直接点击 **更新**，或在克隆目录运行 `./mew update`。使用 systemd 或其他进程管理器时，按[部署更新流程](../zh-CN/deployment/native.md#4-updates-backups-and-failure-checks)操作。 |
| 使用 curl 安装器（`install.sh`） | 在 **菜单 → 更新** 中点击 **更新**（热切换运行时，失败自动回滚）。如需手动 CLI 更新，运行 `mew stop`（或 `mew-ide stop`）后重新执行 `install.sh` 命令。 |
| 使用 PowerShell 安装器（`install.ps1`） | 在 **菜单 → 更新** 中点击 **更新**（热切换运行时，失败自动回滚）。如需手动 CLI 更新，运行 `mew stop`（或 `mew-ide stop`）后重新执行 [PowerShell 安装命令](#install-with-powershell-windows-x64-preview)。 |
| 使用 Windows 安装向导 | 在托管的 WSL 实例中打开 **菜单 → 更新** 点击 **更新**，或从 **更新** 中显示的发布页下载并运行新版安装 EXE。 |
| 使用 Termux 安装器（`install-termux.sh`） | 在 **菜单 → 更新** 中点击 **更新**（在同级目录构建已校验源码包，原子切换并支持回滚），或运行 `mew stop` 后重新执行 `install-termux.sh`。 |

如果版本检查不可用，请沿用原先的安装方式更新，并复用自定义的数据目录或工作区配置，以便安装器找到已有文件。

<a id="source-launcher-commands"></a>

### 源码启动器命令

请在 Mew 仓库目录中运行以下命令（Windows 用户请在 Ubuntu 终端中运行）。贡献者可参阅[为隔离 UI 测试准备 Chromium](../../.mew/docs/development/browser-dependencies.md)。

```bash
./mew start                    # Start the server
./mew stop                     # Stop it
./mew restart                  # Restart it
./mew                          # List available commands
./mew status                   # Show status and paths
./mew logs                     # Follow the server log
./mew update                   # Pull origin/main, install, build, and restart
./mew desktop-setup            # Prepare the desktop helper without restarting mew
./mew users list               # Show the owner or recovery candidates
```

`./mew update` 采用 fast-forward 方式拉取更新。

配置与运行时数据默认保存在代码仓库目录之外：

| 内容 | 路径 |
| --- | --- |
| 配置文件 | `~/.config/mew/config.env` |
| 账户、会话与已完成的智能体对话轮次 | `~/.local/share/mew/` |
| 日志 | `~/.local/state/mew/` |

删除代码克隆目录不会删除上述文件。请将这些目录与你的工作区及所有 Postgres 数据一并备份。配置覆盖项见[服务器配置](../zh-CN/configuration/environment.md#server-settings)。

如需从手机或其他电脑连接，请参阅[远程访问](#remote-access)。服务器默认仅绑定本机地址；通过 `./mew start` 运行的个人安装不会自动注册开机自启服务。


在 macOS 上，mew 会在打开终端前自动修复 `node-pty` 1.1.0 中 `spawn-helper` 缺失的执行权限。如果终端一直保持空白，请检查服务器日志中的 `[mew:terminal]` 错误。

<a id="documentation"></a>

## 文档

可从[文档地图](../../.mew/docs/_docs.md)开始浏览。详细的产品规格、使用说明、运维流程与工作记录均存放在 `docs/` 中；本指南主要涵盖安装与日常使用。代码变更时请同步更新对应文档。

| 主题 | 入口 |
| --- | --- |
| 项目、编辑、终端、浏览器、命令与数据库 | [用户指南](../zh-CN/guides/MOC.md) |
| 环境变量、账户、搜索与智能体运行时 | [配置](../zh-CN/configuration/MOC.md) |
| HTTPS、systemd、更新与备份 | [部署](../zh-CN/deployment/native.md) |
| 代码结构、包管理、界面、协作与智能体协议 | [开发文档](../../.mew/docs/development/MOC.md) |
| 产品规格、运维、当前工作与历史记录 | [文档地图](../../.mew/docs/_docs.md) |
| 按账户划分的功能与文件权限 | [账户设置](../zh-CN/configuration/accounts.md#my-account-and-account-management) · [访问控制](../../.mew/docs/development/access-control.md) |
| 角色、认证与访客访问 | [安全说明](../zh-CN/operations/security.md) |

在 Linux 上，运行 `sh native/agent-memory/install.sh` 可为智能体任务安装内存限制。启用方式、状态检查、低内存任务挂起、队列保持与错误上报详见[智能体内存保护](../zh-CN/operations/agent-memory.md)。
