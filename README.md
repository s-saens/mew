# Mew · My Easy Workspace

**Run AI agents on your own machine. Pick up the work from any browser.**

Mew is a self-hosted development workspace for code, Markdown, and AI agents. Start a task on your desktop, close the browser, and review the diff on your phone. Your files, terminals, and agent sessions stay on the host.

[Get started](#get-started) · [Why Mew?](docs/why-mew.md) · [Screenshot tour](docs/guides/overview.md) · [User guides](docs/guides/MOC.md) · [Documentation](docs/README.md)

![Mew in Midnight: the Atlas Web project explorer, launch plan, and an AI agent conversation, with the capybara Mewpet](docs/assets/screenshots/desktop.png)

## Why Mew?

- **Work where you write.** Type `/ai` and press Space in a project note or source file. Ask an agent to edit the passage under your cursor, then review the change in Git.
- **Keep several projects in sight.** Put the API, web app, and docs side by side, each with its own files and agent conversation.
- **Let work continue while you’re away.** The host keeps agents running when you close the browser. If a usage limit reports a reset time, Mew can schedule a follow-up automatically.
- **Choose your host.** Run Mew on a home computer, a server, or even an Android phone with Termux. [Connect from another device](#open-it-from-another-device) without installing a desktop client.

The editor, terminal, Git tools, and agent panels come built in. Connect your preferred [agent runtime](docs/configuration/agent-runtimes.md) without assembling a plugin stack. [Explore what makes Mew different](docs/why-mew.md).

## What you can do

### Write documents next to your code

Edit Markdown as a rendered document or switch to its source. Use checklists, tables, links, and document properties; open code files in the same editor. Split the workspace to keep your notes beside the implementation. Content saves automatically to files in your folder.

[Document editing](docs/guides/editor.md) · [Projects and file search](docs/guides/projects.md)

### Run terminals and AI agents

Open a project terminal or an AI conversation from the dock. Configure your runtime, attach files, use skills and MCP tools, and return to saved conversations. Arrange panels around the work you are doing.

[Terminals and agents](docs/guides/terminal-agents.md) · [Runtime setup](docs/configuration/agent-runtimes.md)

Mew includes documentation skills for Korean, English, Japanese, and Simplified Chinese, plus a shared commit skill. Open **Skills management → Mew** in the agent panel to inspect them. [Skills and MCP](docs/configuration/agent-harness.md).

### Keep eight projects in view

Switch **Layout → Multi-project mode** to arrange independent project panels on one screen. Each project keeps its own files, tools, working directory, and conversations. Give every project an agent panel, or mix agents with documents and Git.

![Eight projects arranged in four columns and two rows, each showing its own English agent conversation in Mew's multi-project mode](docs/assets/screenshots/multi-project.png)

*Atlas Web, Orbit API, Studio UI, Beacon Docs, Pulse Analytics, Horizon Mobile, Nimbus Infra, and Meadow Notes, each with a separate agent conversation.*

[Multi-project controls](docs/guides/projects.md#desktop-workspace-modes)

### Review the work in Git

See changed files and commit history without leaving the workspace. Open a diff, check what an agent changed, and choose the files to commit. Autosave and Git commits are separate, so you decide when to record a change.

[Git workflow](docs/guides/projects.md#git-operations-panel)

### Connect from your phone and share a document

Each server has one owner. Continue editing from another signed-in device, keep document comments, or publish a read-only file or folder link. On a phone, switch between the editor and tools with the bottom dock.

<br/>

<img src="docs/assets/screenshots/mobile.png" alt="Mew on a phone showing the Atlas Web launch plan and bottom dock" width="300">

<br/>

<img src="docs/assets/screenshots/mobile-agent.png" alt="Mew on a phone showing an English agent conversation about the Atlas Web launch checklist" width="300">

<br/>

*Read the plan, then switch to the agent conversation from the same phone. Browser captures at a mobile viewport; see [capture details](docs/guides/overview.md#capture-details).*

[Collaboration and sharing](docs/guides/collaboration.md) · [Mobile controls](docs/guides/editor.md#mobile-and-fullscreen)

Also available: [PDF annotation](docs/guides/editor.md#reading-and-annotating-pdfs), [project app tabs](docs/guides/browser.md), [Postgres tables](docs/guides/database.md), and [command buttons and schedules](docs/guides/commands.md). The prebuilt installer prepares local Postgres automatically; source installations can configure their own connection.

## Get started

Mew runs on **Linux, macOS, Windows (WSL 2 or native x64), Android Termux, and Docker / Podman containers**. Choose one installation route:

| Route | Run it from | Command |
| --- | --- | --- |
| 1\. curl (Linux / macOS / WSL 2) | A Linux, macOS, or existing WSL 2 Ubuntu terminal | The one-line `install.sh` command below |
| 2\. PowerShell (Windows native x64) | 64-bit PowerShell on Windows 10 1809+ / 11 | [PowerShell one-liner](docs/guides/getting-started-en.md#install-with-powershell-windows-x64-preview) |
| 3\. Termux (Android) | Termux terminal | `curl -fsSL https://github.com/s-saens/mew/releases/latest/download/install-termux.sh | bash` |
| 4\. Docker / Podman (Linux amd64·arm64) | Docker Engine, Docker Compose, or rootless Podman | [Container deployment](docs/deployment/container.md) (`ghcr.io/s-saens/mew:latest` / `compose.yaml`) |
| 5\. Source | A terminal with the [platform prerequisites](docs/guides/getting-started-en.md#install-from-source) | Clone the repository, then `./mew setup` |

**Prebuilt installers and container images are built from the same unified** `v<version>` **GitHub Release without requiring npm or Git first.** [Release status](.mew/docs/operations/cli-release.md).

On Linux, macOS, or WSL 2, install a private Node runtime and prebuilt Mew launcher with one command:

```bash
curl -fsSL https://github.com/s-saens/mew/releases/latest/download/install.sh | bash
```

The installer uses default settings, prepares local Postgres (on POSIX/WSL), starts Mew in the background, and registers login startup (systemd, launchd, WSL Task Scheduler, or Windows Task Scheduler for native Windows). The browser opens administrator creation, usually at `http://localhost:5000`. Once running, update directly from **Menu → Updates → Update** in the browser with automatic rollback on failure. [Prebuilt installation details](docs/guides/getting-started-en.md#install-with-curl-after-the-first-release).

To run Mew in Docker or Podman (standalone or with separated PostgreSQL 16 via `compose.yaml`):

```bash
docker run -d --name mew -p 127.0.0.1:5000:5000 -v mew_data:/data -v "$PWD:/workspace" ghcr.io/s-saens/mew:latest
```

Check `docker logs mew` on a fresh `/data` volume for the one-time administrator setup link. See [Container deployment](docs/deployment/container.md) for Compose, Podman, non-root UID/GID mapping, and image updates.

For source installation, follow your [Windows / WSL 2](docs/guides/getting-started-en.md#windows-wsl-2), [macOS](docs/guides/getting-started-en.md#macos), or [Linux](docs/guides/getting-started-en.md#linux) prerequisites, then run:

```bash
git clone https://github.com/s-saens/mew.git
cd mew
./mew setup
```

Source setup installs dependencies, asks for configuration, then builds and starts Mew. Create the administrator account through the private setup link, or sign in with an existing account. Open **Add project** in the header's project selector to choose a working folder. [First-use walkthrough](docs/guides/first-steps.md).

> **Windows installer:** A separate single-file x64 wizard is implemented in source. Its first signed EXE and clean-Windows acceptance are pending. [Release status](.mew/docs/operations/cli-release.md#windows-installation-wizard).

> **Windows without WSL:** The native Windows x64 PowerShell installer supplies its own Node.js, adds `mew` and `mew-ide` to your User `Path`, supports background daemon and login autostart (`mew status`, `mew stop`, `mew disable-autostart`, `mew remove`, or `mew-ide ...`), and supports GUI one-click updates. [PowerShell installation](docs/guides/getting-started-en.md#install-with-powershell-windows-x64-preview).

## Open it from another device

[Mewlink](https://link.mew.run) helps another browser connect to your running mew instance. It handles device registration and connection setup; workspace data travels directly between the host and the connecting browser. You do not need your own domain or router port forwarding.

After creating the first administrator, Mew opens **Agent setup** to configure agent runtimes and task defaults, followed by a popup with **Mewlink**, **Tailscale**, and **Cloudflare Tunnel**. Reopen agent setup from **Menu → Agent setup**. Open **Menu → Mewlink** to return to the same choices later. Local installation requires no remote-service account; follow the selected provider's sign-in and setup steps when you want remote access.

1. On the host, sign in as owner and open **Menu → Mewlink → Register device**.
2. Follow the registration link, sign in to Mewlink, and choose your username and device name.
3. Open the displayed device address on another device, such as `https://link.mew.run/you/laptop`. Sign in with the host's **local mew email and password**. Opening this address does not require a Mewlink account.

Sign in at `https://link.mew.run/you` to see your registered devices. This dashboard is visible only to its account owner.

Keep the host awake, online, and running mew. Networks that block direct connections can prevent access. Mewlink registration and local mew sign-in are separate; connecting devices do not need registration.

[Remote access, account access, and alternatives](docs/guides/getting-started-en.md#remote-access) · [Connection validation scope](.mew/docs/development/remote-access.md#verification-and-remaining-gates)

## Documentation

| Topic | Start here |
| --- | --- |
| Open a folder, edit a document, and review changes | [First steps](docs/guides/first-steps.md) |
| Find a feature's everyday controls | [User guides](docs/guides/MOC.md) |
| Accounts, appearance, search, agents, skills, and MCP | [Configuration](docs/configuration/MOC.md) |
| Server installation, HTTPS, updates, and recovery | [Deployment](docs/deployment/_deployment.md) · [Operations](docs/operations/MOC.md) |
| Architecture, implementation contracts, and verification | [Development](.mew/docs/development/MOC.md) |
| Features, work records, research, and history | [Project knowledge](.mew/docs/AGENT.md) |

Project documentation is maintained in English. Earlier locale-specific guide paths are retained for existing links.

## Security

- Passwords use salted hashes. Login attempts are rate limited, and password changes invalidate existing password sessions.
- The server enforces file and feature permissions and rechecks active connections when access changes.
- Origin checks protect state-changing requests and browser WebSocket connections. Raw file views use sandboxing or separate origins.
- Workspace file APIs block access to server account data. Stored GitHub tokens are encrypted and removed when an account is deleted.

Terminal and agent access uses the server user's OS permissions. Keep owner credentials private. See [Security](docs/operations/security.md) and [upgrading an existing installation](docs/configuration/accounts.md#upgrading-an-existing-installation).

## Development

Read the [development setup](docs/development/getting-started.md) before changing code. Agent work also follows the [repository execution rules](.mew/docs/development/getting-started.md).

Mew is an independent project. This repository owns its [agent instructions](AGENTS.md), [documentation rules](.mew/docs/README.md), and [decision records](.mew/docs/decisions/_decisions.md).

```bash
npm ci
npm run dev     # Private development UI, port 4999
npx tsc -b      # Type checks
npm test
npm run lint
npm run check:docs
```

The server serves `dist/` directly, so a build changes the UI assets a running instance serves. The agent composer's [Build and Deploy selections](docs/guides/project-setup.md#build-verification) are explicit instructions for the submitted message and override older saved build/deploy requirements or prohibitions. Build on uses `npm run build` in this repository, with failure repair and rechecking; Build off skips that build. Deploy on authorizes the task's documented deployment after verification. Requests without selections retain the required-build default and do not authorize automatic deployment. Neither selection authorizes the launcher or server start, stop, or restart; those operations require a separate explicit request. Follow the [execution rules](.mew/docs/development/getting-started.md#execution-and-verification).

For documentation work, follow the [writing rules](.mew/docs/README.md); agents start at [.mew/docs/AGENT.md](.mew/docs/AGENT.md).

## License

[Mew Source Available License 1.0](LICENSE). Personal and internal business use, including paid work and private modifications, is permitted. Selling Mew or modified versions, or offering them as paid hosting or SaaS, requires a separate commercial license. Renaming or bundling Mew does not remove these restrictions. You retain the rights to your own documents, code, and other output.

The project owner retains commercial rights to code they own or are authorized to license. Third-party licenses and rights already granted for earlier MIT releases remain in effect. Mew is source-available with commercial restrictions. See the [license decision](.mew/docs/decisions/0053-source-available-license.md) for the scope and [contribution requirements](docs/development/contributing.md) before submitting changes.
