---
title: "Getting started with mew"
updated: "2026-12-01"
description: "Covers the WSL/Linux/macOS curl installer, native Windows PowerShell installer, Termux installer, source setup, and GUI self-updates. Includes platform prerequisites, data preservation, initial setup, remote access, and Mewlink two-factor sign-in."
---

# Getting started with mew

**English** · [한국어](../ko/guides/getting-started.md) · [日本語](../ja/guides/getting-started.md) · [简体中文](../zh-CN/guides/getting-started.md)

mew opens folders on your computer or server in a browser. Edit Markdown and code, run terminals and AI agents, review Git changes, and work on documents together. You can use it from your phone, too.

[First steps](#first-steps) · [Remote access](#remote-access) · [Running and updating](#running-and-updating) · [Documentation](#documentation)

<a id="run-with-one-command-after-the-first-release"></a>

## Quick start

Choose one route:

| Route | Prerequisites | Continue with |
| --- | --- | --- |
| 1. curl (Linux / macOS / WSL 2) | Bash, curl, and an existing Linux, macOS, or WSL 2 Ubuntu terminal | [Run the shell installer](#install-with-curl-after-the-first-release) |
| 2. PowerShell (Windows native x64) | 64-bit PowerShell on Windows 10 1809+ or Windows 11 | [Run the PowerShell installer](#install-with-powershell-windows-x64-preview) |
| 3. Termux (Android) | Termux with curl | [Run the Termux installer](#termux-on-android) |
| 4. Docker / Podman (Linux amd64·arm64) | Docker Engine, Docker Compose, or rootless Podman | [Run in a container](#run-with-docker-or-podman) |
| 5. Source | Git and the platform's build prerequisites | [Clone and run setup](#install-from-source) |

**Prebuilt installers and container images are published from the same unified `v<version>` GitHub Release without requiring npm or Git first.** [Release status](../../.mew/docs/operations/cli-release.md).

### Run with Docker or Podman

Run Mew with separated PostgreSQL 16 via [`compose.yaml`](../../compose.yaml):

```bash
curl -fsSLO https://raw.githubusercontent.com/s-saens/mew/main/compose.yaml
mkdir -p ./workspace
docker compose up -d
docker compose logs mew
```

Or run standalone without PostgreSQL:

```bash
docker run -d --name mew -p 127.0.0.1:5000:5000 -v mew_data:/data -v "$PWD:/workspace" ghcr.io/s-saens/mew:latest
docker logs mew
```

Open the printed `#setup=` link on a fresh `/data` volume to create your administrator account. Update containers with `docker compose pull && docker compose up -d`. Full Docker, Podman, volume permission, and security instructions live in [Container deployment](../deployment/container.md).

### Install with PowerShell (Windows x64 preview)

Open 64-bit PowerShell in your project folder on Windows 10 version 1809 or later or Windows 11. The installer supplies its own Node.js and standalone CLI launcher. Run:

```powershell
& ([scriptblock]::Create((Invoke-RestMethod -UseBasicParsing 'https://github.com/s-saens/mew/releases/latest/download/install.ps1')))
```

The installer runs in both the built-in Windows PowerShell 5.1 and PowerShell 7. Installers from v0.1.13 and earlier stopped on Windows PowerShell 5.1 with a `Split-Path` `AmbiguousParameterSet` error after installing; rerun the command above to finish setup.

The script selects the newest stable `v<version>` release containing the required Windows assets, installs into `%LOCALAPPDATA%\mew-bootstrap`, creates `mew.cmd` and `mew-ide.cmd` (preserving any unrelated existing `mew.cmd`), adds `%LOCALAPPDATA%\mew-bootstrap` to your Windows User `Path` and current PowerShell session (skip with `-NoModifyPath` or `MEW_NO_MODIFY_PATH=1`), starts Mew in the background, registers a per-user Windows login task, and opens Mew in the browser. Accounts and conversations default to `%LOCALAPPDATA%\mew\data`.

Manage the background instance with `mew` (or `mew-ide`) from PowerShell or Command Prompt:

```powershell
mew                    # List available commands (also: mew-ide)
mew start              # Reopen or start Mew
mew status             # Check status and URL
mew stop               # Stop Mew while preserving data
mew disable-autostart  # Remove the Windows login task
mew remove             # Completely remove Mew (use --keep-data to keep accounts/config; alias: mew uninstall)
```

If you opted out of `Path` registration, call `& "$env:LOCALAPPDATA\mew-bootstrap\mew.cmd"` (or `mew-ide.cmd`) directly. Use `--foreground` for terminal-owned execution or `--no-autostart` to omit login registration. Append `-InstallOnly` to the initial command to install the launchers and private Node.js without starting yet, or `-Version <version>` to pin a published release. Native Windows runs directly without WSL; browser desktop streaming remains a Linux/WSL feature, and document databases require an existing PostgreSQL connection via `DATABASE_URL`. [Preview scope and release status](../../.mew/docs/development/windows-native.md#execution-updates-and-scheduling).

### Install with curl (after the first release)

Open your existing **WSL 2 Ubuntu terminal**, a Linux terminal, or macOS Terminal and run:

```bash
curl -fsSL https://github.com/s-saens/mew/releases/latest/download/install.sh | bash
```

The script automatically resolves the latest published GitHub release (`v<version>`, with compatibility fallback for legacy `mew-cli-v<version>`), downloads a checksum-pinned private Node runtime and the matching standalone Mew launcher into your user directory, and runs Mew. Set `MEW_INSTALL_VERSION=<version>` to pin a specific version. You do not install npm, clone the repository, or compile Mew first. It then applies default configuration, managed Postgres, background execution, browser administrator creation, and the remote-access popup automatically. Browser preparation may require sudo or other OS authorization.

In WSL, curl uses the distribution and Linux user you already opened. Windows interoperability must be enabled so Mew can open your Windows browser and register a per-user Windows login task. The task starts this same distribution after Windows sign-in; user systemd is not required. The script does not create another WSL distribution. Keep your projects in the Linux filesystem, such as `~/mew-workspace`.

Native Linux uses user systemd for login startup; macOS uses a user LaunchAgent. The same Linux/macOS versions, CPU architectures listed above apply.

The convenience commands are installed at `~/.local/bin/mew` and `~/.local/bin/mew-ide` (any unrelated existing `mew` command is preserved with a warning). When `~/.local/bin` is not already on `PATH`, the installer adds it to your shell profile (`~/.zshrc`, `~/.bashrc`, `~/.profile`, or fish `conf.d/mew.fish`) unless `MEW_NO_MODIFY_PATH=1` is set. Open a new terminal (or source the updated profile printed by the installer) and run:

```bash
mew                    # List available commands (also: mew-ide)
mew start              # Reopen or start Mew
mew status             # Check status and URL
mew stop               # Stop Mew while preserving data
mew disable-autostart  # Remove Mew's login registration
mew remove             # Completely remove Mew (use --keep-data to keep accounts/config/DB; alias: mew uninstall)
```

`stop` preserves account and database data. `disable-autostart` removes Mew's login registration. `remove` (or `uninstall`) stops Mew, unregisters login startup, removes Mew's launchers, PATH entries, private Node, runtimes, and Mew data after confirmation (`--keep-data` preserves accounts, conversations, config, and local Postgres; `--dry-run` previews; `-y`/`--yes` skips the prompt; workspace folders are never deleted). See [Running and updating](#running-and-updating) for updates.

### Install from source

Install the prerequisites for [Windows / WSL 2](#windows-wsl-2), [macOS](#macos), or [Linux](#linux), then clone and build Mew:

```bash
git clone https://github.com/s-saens/mew.git
cd mew
./mew setup
```

This route builds the app locally and asks for source-installation settings. The following platform steps and [Finish setup](#finish-setup) apply to this route.

### Windows (WSL 2)

A single-file Windows x64 installation wizard is implemented in source. Its first signed EXE, runtime publication, and clean-Windows checks are still pending, so there is no approved installer download yet. Once released, it will prepare its own environment, continue after any required Windows restart, and open administrator account creation in your browser. It preserves existing WSL environments and does not install Rust or compiler tools on Windows. [Installer release status](../../.mew/docs/operations/cli-release.md#windows-installation-wizard). For now, use the manual steps below.

Run mew inside Ubuntu on WSL 2, then open it in your Windows browser.

**1. Install WSL and Ubuntu.** Open PowerShell as administrator and run:

```powershell
wsl --install -d Ubuntu
```

Restart Windows, open **Ubuntu** from the Start menu, and create a Linux username and password. This is a separate account from your Windows login. The command requires Windows 11 or Windows 10 version 2004 (build 19041) or later. See [Microsoft's WSL installation guide](https://learn.microsoft.com/en-us/windows/wsl/install) if installation fails.

If you already have Ubuntu installed, check it from PowerShell with `wsl -l -v`. If its version is `1`, run `wsl --set-version Ubuntu 2`, using the distribution name shown in the list.

**2. Install mew.** Run these commands in **Ubuntu**:

```bash
sudo apt update
sudo apt install -y git curl ca-certificates build-essential python3
mkdir -p ~/apps
cd ~/apps
git clone https://github.com/s-saens/mew.git
cd mew
./mew setup
```

Accept the offer to install Node with nvm if prompted. Keep the repository and your projects in the Linux filesystem, such as `~/apps` and `~/mew-workspace`, for better performance with Linux tools. You can open the current folder in Windows Explorer with `explorer.exe .`. See [Microsoft's WSL file storage guidance](https://learn.microsoft.com/en-us/windows/wsl/setup/environment#file-storage).

**3. Sign in.** Follow the [setup prompts below](#finish-setup), then open the printed URL in Edge, Chrome, or another Windows browser. It is usually `http://localhost:5000`; [WSL forwards localhost access from Windows](https://learn.microsoft.com/en-us/windows/wsl/networking#accessing-linux-networking-apps-from-windows-localhost).

### macOS

**1. Install Apple's command line tools.** Open Terminal and run:

```bash
xcode-select --install
```

Wait for the installation window to finish. If the tools are already installed, continue.

**2. Install Homebrew and the required tools.** If `brew` is not installed, run the command from [Homebrew](https://brew.sh/):

```bash
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
```

Follow the installer's **Next steps** to add Homebrew to your shell, then run:

```bash
brew install python
```

**3. Install mew.** In the same Terminal window:

```bash
mkdir -p ~/apps
cd ~/apps
git clone https://github.com/s-saens/mew.git
cd mew
./mew setup
```

Accept the offer to install Node with nvm if prompted. Follow the [setup prompts below](#finish-setup), then open the printed URL in your browser.


### Linux

On Debian or Ubuntu:

```bash
sudo apt update
sudo apt install -y git curl ca-certificates build-essential python3
mkdir -p ~/apps
cd ~/apps
git clone https://github.com/s-saens/mew.git
cd mew
./mew setup
```

On other distributions, install the equivalent packages first. Follow [Finish setup](#finish-setup). For a server that should start on boot or accept remote connections, use the [deployment guide](../deployment/native.md).

#### Termux on Android

From a native Termux terminal, download the latest unified Mew release and run setup in one command:

```bash
pkg install -y curl && curl -fsSL https://github.com/s-saens/mew/releases/latest/download/install-termux.sh | bash
```

The installer discovers the latest published `v<version>` release (or falls back to legacy `mew-termux-v*` releases), verifies `mew-source.tar.gz` against `SHA256SUMS`, installs into `~/.local/opt/mew-termux-<version>`, and reuses existing settings and data. Once installed, you can also update directly from **Menu → Updates → Update** in Mew. A fresh setup uses `~/mew-workspace` and picks a port starting at 5000. It prepares a local PostgreSQL database when no external `DATABASE_URL` is configured. After the local authentication endpoint responds, setup prints the first-owner link and opens it in the phone browser when `termux-open-url` is available. Keep the link private.

Termux is experimental and full setup has not been verified. When running the source setup directly in Termux, it offers to install a missing Node LTS and npm, compiler, make, and Python using `pkg` without sudo. The official hc builds do not target Android, so Mew-managed CLI jobs require a compatible hc installation. If Node fails to start because of mismatched Termux libraries, update the installed Termux packages with `pkg update` and `pkg upgrade`, then check `node --version` before retrying.

After setup, run `mew` (or `mew-ide`) from any folder to list commands. Use `mew start` to start the server. The installer puts both commands in Termux's `$PREFIX/bin` (which is already on `PATH`). To replace an expired or exposed link on a running instance, run `mew setup-link`.

If setup reports that the server process exited (older installers print `kill ESRCH`), read the last startup error in the server log. At the default location, run:

```bash
tail -n 60 "$HOME/.local/state/mew/mew.log"
```

If setup prints a different log path, use that path. An HTTP readiness timeout means the process was still running at the last check, but the authentication endpoint had not returned the expected response. Setup prints the private link after this check succeeds.

If the latest error says `Failed to load native module: pty.node`, open the installation directory immediately before `/node_modules/node-pty/` in that error. The log can contain entries from several installations. With npm 12, approve the installed version's build script in that directory:

```bash
npm approve-scripts node-pty
```

Then rebuild the terminal module and check that Node can load it:

```bash
npm rebuild node-pty --foreground-scripts &&
  node -e "require('node-pty'); console.log('node-pty OK')"
```

If the rebuild fails, check the first compiler or `gyp` error in its output. Once you see `node-pty OK`, a completed application build can be started from the same directory with `bash ./mew start`. On versions with `setup-link`, run `bash ./mew setup-link` to reopen administrator setup.

For a newer version, follow [Running and updating](#running-and-updating). Server-side Chrome and Playwright features are unavailable on native Termux.

### Finish setup

For source installation with `./mew setup`, enter:

- **Workspace folder:** the parent folder of your projects. The default is `~/mew-workspace`; each folder inside it becomes a project.
- **Port:** `5000` by default. If it is busy, setup chooses an available port nearby.
- **Postgres connection:** optional, for database tables. You can skip it and add it later.

The first administrator is created in the browser after setup, rather than through a terminal email prompt.

Setup installs npm dependencies, builds the app, and starts the server. Use an interactive terminal with network access.

Source setup saves the selected Node executable as `MEW_NODE` in `~/.config/mew/config.env`. It uses the configured Node if present, then a compatible Node in the active nvm environment, then a compatible Node on `PATH`. The source launcher puts that executable's directory first on `PATH` for its npm commands and uses the saved executable for the server. Update `MEW_NODE` before removing its Node version. Existing source installations can set an absolute Node path in the same file.

On a fresh installation, the terminal prints a one-time **security token** (valid for 60 minutes). Open `http://localhost:5000` (or the direct setup link), enter the security token, and create your owner account using a login ID (or email) and password—or choose **Sign in with Mewlink**. Next, optionally enable two-factor authentication (TOTP) or skip it and set it up later in **My account**. If the token is missing or expired, run `mew token` (`./mew token` for source installs) to issue a new one. Existing installations use the local owner. Use **+** in the header to open a project folder, then select a file in the File explorer. [Account setup and recovery](../configuration/accounts.md#first-administrator).

For this source installation, after a reboot open Ubuntu or Terminal and start Mew from its installation folder:

```bash
cd ~/apps/mew
./mew start
```

<a id="remote-access"></a>

### Remote access

Use Mewlink to connect from another browser, or choose Tailscale or Cloudflare Tunnel below. Keep the host awake, online, and running mew. For the proxy alternatives, keep `MEW_BIND=127.0.0.1` and replace `5000` with your setup port.

#### 1. Mewlink

1. Sign in as owner on your local mew. Change any temporary recovery password if required.
2. Open **Menu → Mewlink → Register device**. Follow the one-time URL, sign in to Mewlink, and choose your username and device name.
3. Wait for Online and copy the fixed URL, `https://link.mew.run/<username>/<device-name>`.
4. Open that URL from another PC or phone. It connects without a Mewlink sign-in and shows the host's mew login screen. Sign in with **that computer's local mew email and password**. Connecting browsers need no registration. A valid saved local session can resume on later visits.

Sign in to the device address with the local owner account. To share a file with another person, give them a [public viewing link](collaboration.md#public-file-and-folder-links).

To protect your Mewlink account, open your profile in the Mewlink dashboard and find **2단계 인증** (Two-factor authentication). Register a passkey on a supported browser, or scan the QR code in your authenticator app and enter its six-digit code. You can register both and use either at sign-in. Generate and save the one-time recovery codes if you need a way to sign in after losing your authentication device. At your next sign-in, complete this step after your usual email or provider sign-in. Changes to these settings require a recent sign-in.

The host must stay running and online. Networks that block direct connections show an error. Run `./mew remote-access account` to see the registration instructions again. Operators should follow Central service setup (private `mew-link/docs/operations/remote-central.md`). Applying this authentication change requires updating local mew and redeploying Mewlink; real external-network validation is separate.

For passwordless access, link your verified Mewlink identity from **My account** after signing in to the same connection with your owner password. [Owner identity linking](../configuration/accounts.md#linking-mewlink-to-an-existing-email-account).

#### 2. Tailscale

Use this for your own devices. No domain purchase is needed, and access stays within your private Tailscale network (tailnet).

1. [Install Tailscale](https://tailscale.com/download) on the mew host and each device you want to connect from. Sign in to the same tailnet on all devices.

2. On the mew host, run:

   ```bash
   tailscale serve --bg http://127.0.0.1:5000
   ```

   Follow the printed link to enable HTTPS if prompted. On Linux, use `sudo` if the command reports a permission error. For WSL 2, install Tailscale on **Windows** and run this command in **PowerShell** after confirming that `http://localhost:5000` opens in your Windows browser.

3. With Tailscale connected on your phone or other computer, open the printed `https://<machine>.<tailnet>.ts.net` URL and sign in to mew.

See the official [Tailscale Serve guide](https://tailscale.com/docs/features/tailscale-serve) and [command reference](https://tailscale.com/docs/reference/tailscale-cli/serve).

#### 3. Cloudflare Tunnel

Use this for a stable HTTPS address that works in a browser without installing Tailscale on connecting devices. **A domain managed through Cloudflare DNS is required for this setup.**

1. Buy a domain using the official [Cloudflare domain registration guide](https://developers.cloudflare.com/registrar/get-started/register-domain/), or [add an existing domain to Cloudflare](https://developers.cloudflare.com/fundamentals/manage-domains/add-site/) and follow its nameserver instructions.
2. Follow the official [Cloudflare Tunnel setup guide](https://developers.cloudflare.com/tunnel/get-started/) to create a tunnel and install and run `cloudflared` on the mew host. For WSL 2, run `cloudflared` inside the same Ubuntu environment as mew.
3. Add a **Published application** route with a hostname such as `mew.example.com` and service URL `http://127.0.0.1:5000`. Leave the path empty so mew is served at `/`.
4. Keep `cloudflared` running, then open `https://mew.example.com` from another device and sign in to mew.

This creates a public HTTPS entry point; mew's account permissions still apply. See [Security](../operations/security.md) and the [deployment guide](../deployment/native.md#2-connect-an-https-proxy-or-tunnel) for proxy requirements and connection checks.

## Requirements and permissions

The server runs on Linux or macOS; Windows uses WSL 2. It needs Node 22.18+ or 24+, with Node 24 recommended. Source setup needs Python and a C/C++ toolchain to compile `node-pty`. Select **Terminal → + → Install** beside herdr-core to enable managed terminals and CLI jobs on a supported source installation. Docker is optional for Postgres; running the mew app in a container is not currently supported.

Keep the owner login private. Terminals and agents run with the host OS user’s permissions. Give visitors a read-only file or folder link. [Security](../operations/security.md).

<a id="first-steps"></a>

## Using mew

Create the first administrator by entering the security token from the installation terminal (or run `mew token` for a new one), or sign in with your existing account. Change a temporary recovery password if required.

1. Open a working folder with the header **+**.
2. Select a Markdown or code file from the file list.
3. Open terminals, agents, or Git from the dock when needed.

[Screenshot tour](overview.md) · [First-use walkthrough](first-steps.md) · [User guides](MOC.md).

<a id="projects-files-and-search"></a>

### Projects, files, and search

Open a folder with the header **+**, then select a file on the left. `Ctrl+P` finds filenames; `Ctrl+Shift+F` searches file contents.

[Projects, files, and tasks](projects.md) · [Search and replace](../configuration/search.md) · [Project instructions](project-setup.md).

<a id="writing-code-and-media"></a>

### Writing, code, and media

Use **Hotview** to edit rendered Markdown and **Plain** for its source. File content saves automatically. Open code, tables, attachments, PDFs, and media from the file list.

[Editing, saving, and file history](editor.md).

<a id="git"></a>

### Git

Open **Git** from the dock to see changed files and commit history. Open a file to review its diff and select files for a commit.

[Git panel](projects.md#git-operations-panel).

<a id="collaboration-and-sharing"></a>

### Collaboration and sharing

Edit across your signed-in devices, keep document comments, and publish files or folders for public viewing or editing.

[Collaboration and sharing](collaboration.md) · [Security](../operations/security.md).

<a id="terminals-agents-and-automation"></a>

### Terminals, agents, and automation

Open a terminal or agent from the dock. Install and authenticate your AI runtime first. Follow the guides for conversations, command buttons, and schedules.

[Terminals and agents](terminal-agents.md) · [Runtime setup](../configuration/agent-runtimes.md) · [Commands and schedules](commands.md).

<a id="browser-android-and-remote-desktop"></a>

### Browser

Open a running project from **Found servers** in the command menu. It opens in a new tab on your device.

[Project app tabs and sign-in](browser.md).

<a id="databases"></a>

### Databases

After configuring Postgres, use `/db` to insert a database table in a document. This is separate from Markdown tables; editing documents and code does not require a DB.

[Database tables](database.md).

<a id="layout-settings-and-accounts"></a>

### Layout, settings, and accounts

Open panels from the dock and drag tabs to arrange them. On phones, switch panels with the bottom dock. **Settings** controls theme, language, fonts, shortcuts, Mewpet, and your account.

[Split views and mobile](editor.md) · [Environment and accounts](../configuration/MOC.md).

<a id="running-and-updating"></a>

## Running and updating

Open **Menu → Updates → Check Again** to compare your running version with the latest release available for your installation method. When a newer version is available, click **Update** directly in the **Updates** dialog (supported for curl, PowerShell, Termux, and built-in source installs); Mew verifies the new release before switching and rolls back automatically if the new runtime fails to start.

| How you installed Mew | How to update |
| --- | --- |
| Cloned the Git repository and ran `./mew setup` | Click **Update** in Mew when the built-in launcher manages it, or run `./mew update` from the clone. For systemd or another supervisor, use the [deployment procedure](../deployment/native.md#4-updates-backups-and-failure-checks). |
| Ran the curl installer (`install.sh`) | Click **Update** in **Menu → Updates** (hot-swaps the runtime with automatic rollback). For manual CLI updates, run `mew stop` (or `mew-ide stop`) and rerun the `install.sh` command. |
| Ran the PowerShell installer (`install.ps1`) | Click **Update** in **Menu → Updates** (hot-swaps the runtime with automatic rollback). For manual CLI updates, run `mew stop` (or `mew-ide stop`) and rerun the [PowerShell install command](#install-with-powershell-windows-x64-preview). |
| Ran the Windows setup wizard | Click **Update** in **Menu → Updates** inside the managed WSL instance, or download and run the newer setup EXE from the release shown in **Updates**. |
| Ran the Termux installer (`install-termux.sh`) | Click **Update** in **Menu → Updates** (builds the verified source archive in a sibling directory and swaps atomically with rollback), or run `mew stop` and rerun `install-termux.sh`. |

If the check is unavailable, use the same installation method you used before. Reuse any custom data or workspace settings so the installer can find your existing files.

### Source launcher commands

Run these commands from the Mew repository. On Windows, use the Ubuntu terminal. Contributors can [prepare Chromium for isolated UI tests](../../.mew/docs/development/browser-dependencies.md).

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

`./mew update` uses a fast-forward pull.

Settings and runtime data live outside the clone by default:

| Contents | Location |
| --- | --- |
| Configuration | `~/.config/mew/config.env` |
| Accounts, sessions, and completed agent turns | `~/.local/share/mew/` |
| Logs | `~/.local/state/mew/` |

Deleting the clone leaves these files in place. Back them up along with your workspace and any Postgres data. See [server configuration](../configuration/environment.md#server-settings) for overrides.

To connect from a phone or another computer, follow [Remote access](#remote-access). The default server binding is local to the host. A personal `./mew start` installation does not register an automatic startup service.


On macOS, mew repairs a missing execute permission on `node-pty` 1.1.0's `spawn-helper` before opening a terminal. If a terminal stays blank, check the server log for `[mew:terminal]` errors.

<a id="documentation"></a>

## Documentation

Start at the [document map](../../.mew/docs/_docs.md). Detailed product specs, usage, operating procedures, and work records belong in `docs/`; this guide covers setup and everyday use. Update the relevant documentation whenever code changes.

| Topic | Start here |
| --- | --- |
| Projects, editing, terminals, browsers, commands, and databases | [User guides](MOC.md) |
| Environment variables, accounts, search, and agent runtimes | [Configuration](../configuration/MOC.md) |
| HTTPS, systemd, updates, and backups | [Deployment](../deployment/native.md) |
| Code structure, packages, UI, collaboration, and agent protocols | [Development docs](../../.mew/docs/development/MOC.md) |
| Product specs, operations, current work, and history | [Document map](../../.mew/docs/_docs.md) |
| Per-account features and file permissions | [Account settings](../configuration/accounts.md#my-account-and-account-management) · [Access control](../../.mew/docs/development/access-control.md) |
| Roles, authentication, and guest access | [Security](../operations/security.md) |

On Linux, `sh native/agent-memory/install.sh` installs memory limits for agent work. See [agent memory protection](../operations/agent-memory.md) for activation, checks, low-memory job suspension, queue holds, and error reporting.
