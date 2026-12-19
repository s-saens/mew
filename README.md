# Mew · My Easy Workspace

**English** · [한국어](README.ko.md) · [日本語](README.ja.md) · [简体中文](README.zh-CN.md)

**Run AI agents on your own machine. Pick up the work from any browser.**

Self-hosted development workspace for code, Markdown, and AI agents. Start a task on desktop, close the browser, and review the diff on your phone — files, terminals, and agent sessions stay on the host.

[Get started](#get-started) · [Why Mew?](docs/why-mew.md) · [Screenshot tour](docs/guides/overview.md) · [User guides](docs/guides/MOC.md) · [Documentation](docs/README.md)

![Mew in Midnight: the Atlas Web project explorer, launch plan, and an AI agent conversation, with the capybara Mewpet](docs/assets/screenshots/desktop.png)

## Why Mew?

- **Work where you write** — Type `/ai` and press Space in any note or source file to edit under your cursor, then review the change in Git.
- **Keep several projects in sight** — Open API, web app, and docs side by side, each with its own files and agent conversation.
- **Continue while you're away** — Agents stay running on the host after you close the browser. When a usage limit reports a reset time, Mew can schedule an automatic follow-up.
- **Choose your host** — Run on a home PC, server, or Android phone (Termux), and [connect from any browser](#open-it-from-another-device) without installing a desktop client.
- **No plugin stack** — Editor, terminal, Git tools, and agent panels come built in; connect your preferred [agent runtime](docs/configuration/agent-runtimes.md) directly.

[Explore what makes Mew different](docs/why-mew.md)

## What you can do

- **Documents & code** — Edit Markdown rendered or as raw source (checklists, tables, links, document properties) alongside code in split view; autosaves straight to local files. ([Editor](docs/guides/editor.md) · [Projects & search](docs/guides/projects.md))
- **Terminals, agents & skills** — Open project terminals and saved AI conversations from the dock with file attachments, MCP tools, and built-in documentation skills (`ko`, `en`, `ja`, `zh-CN`) plus a shared commit skill (**Manage skills → Mew**). ([Terminals & agents](docs/guides/terminal-agents.md) · [Runtime setup](docs/configuration/agent-runtimes.md) · [Skills & MCP](docs/configuration/agent-harness.md))
- **Git review** — View changed files, diffs, and commit history in-workspace. Autosave and Git commits stay separate, so you decide when to record a change. ([Git workflow](docs/guides/projects.md#git-operations-panel))
- **Multi-project mode** — Switch **Layout → Multi-project mode** to run up to eight independent project panels on one screen (own files, tools, working directory, and conversations). ([Multi-project controls](docs/guides/projects.md#desktop-workspace-modes))
- **Phone access & sharing** — Single owner per server; continue from another signed-in device via the mobile bottom dock, keep document comments, or share read-only file/folder links. ([Collaboration & sharing](docs/guides/collaboration.md) · [Mobile controls](docs/guides/editor.md#mobile-and-fullscreen))
- **Built-in extras** — [PDF annotation](docs/guides/editor.md#reading-and-annotating-pdfs), [project app tabs](docs/guides/browser.md), [Postgres tables](docs/guides/database.md) (local Postgres prepared by the prebuilt installer; configurable on source installs), and [command buttons & schedules](docs/guides/commands.md).

![Eight projects arranged in four columns and two rows, each showing its own English agent conversation in Mew's multi-project mode](docs/assets/screenshots/multi-project.png)

*Multi-project mode: Atlas Web, Orbit API, Studio UI, Beacon Docs, Pulse Analytics, Horizon Mobile, Nimbus Infra, and Meadow Notes, each with a separate agent conversation.*

<p>
  <img src="docs/assets/screenshots/mobile.png" alt="Mew on a phone showing the Atlas Web launch plan and bottom dock" width="280">
  <img src="docs/assets/screenshots/mobile-agent.png" alt="Mew on a phone showing an English agent conversation about the Atlas Web launch checklist" width="280">
</p>

*Mobile viewport captures: switch between the launch plan and agent conversation from the bottom dock. ([Capture details](docs/guides/overview.md#capture-details))*

## Get started

Runs on **Linux, macOS, Windows (WSL 2 or native x64), Android Termux, and Docker / Podman**. Prebuilt installers and container images ship from the same unified `v<version>` GitHub Release — no npm or Git required first ([Release status](.mew/docs/operations/cli-release.md)).

| Route | Environment | Command / Entry |
| --- | --- | --- |
| 1. curl | Linux, macOS, or WSL 2 Ubuntu | `install.sh` one-liner below |
| 2. PowerShell | Windows 10 1809+ / 11 (64-bit native x64) | [PowerShell one-liner](docs/guides/getting-started-en.md#install-with-powershell-windows-x64-preview) |
| 3. Termux | Android Termux | `curl -fsSL https://github.com/s-saens/mew/releases/latest/download/install-termux.sh \| bash` |
| 4. Container | Docker Engine, Compose, or rootless Podman (`amd64`·`arm64`) | [Container deployment](docs/deployment/container.md) (`ghcr.io/s-saens/mew:latest` / `compose.yaml`) |
| 5. Source | Host with [platform prerequisites](docs/guides/getting-started-en.md#install-from-source) | Clone + `./mew setup` |

### One-line install (Linux / macOS / WSL 2)

```bash
curl -fsSL https://github.com/s-saens/mew/releases/latest/download/install.sh | bash
```

Installs a private Node runtime and launcher, prepares local Postgres (POSIX/WSL), starts Mew in the background, registers login autostart (systemd, launchd, WSL Task Scheduler, or Windows Task Scheduler for native Windows), and opens admin setup (usually `http://localhost:5000`). Update in-browser via **Menu → Updates → Update** with automatic rollback on failure ([Details](docs/guides/getting-started-en.md#install-with-curl-after-the-first-release)).

### Docker / Podman

```bash
docker run -d --name mew -p 127.0.0.1:5000:5000 -v mew_data:/data -v "$PWD:/workspace" ghcr.io/s-saens/mew:latest
```

Check `docker logs mew` on a fresh `/data` volume for the one-time admin setup link. See [Container deployment](docs/deployment/container.md) for Compose + PostgreSQL 16, Podman, non-root UID/GID mapping, and image updates.

### Source install

Install prerequisites for [Windows / WSL 2](docs/guides/getting-started-en.md#windows-wsl-2), [macOS](docs/guides/getting-started-en.md#macos), or [Linux](docs/guides/getting-started-en.md#linux), then run:

```bash
git clone https://github.com/s-saens/mew.git
cd mew
./mew setup
```

Installs dependencies, prompts for configuration, builds, and starts Mew. Create the admin account via the setup link (or sign in), then open **Add project** in the header selector ([First steps](docs/guides/first-steps.md)).

- **Windows native (no WSL):** The x64 PowerShell installer bundles Node.js, adds `mew` and `mew-ide` to User `Path`, runs as a background daemon with login autostart (`mew status`, `mew stop`, `mew disable-autostart`, `mew remove`, or `mew-ide ...`), and supports GUI one-click updates ([PowerShell guide](docs/guides/getting-started-en.md#install-with-powershell-windows-x64-preview)).
- **Windows EXE wizard (pending):** A single-file x64 wizard exists in source; its first signed EXE and clean-Windows acceptance are pending ([Release status](.mew/docs/operations/cli-release.md#windows-installation-wizard)).

## Open it from another device

[Mewlink](https://link.mew.run) handles device registration and connection setup without your own domain or router port forwarding; workspace data travels directly between host and browser.

After initial admin creation, Mew opens **Agent setup** (**Menu → Agent setup**), followed by remote-access options (**Mewlink**, **Tailscale**, **Cloudflare Tunnel**; reopen via **Menu → Mewlink**). Local installation needs no remote-service account.

1. Sign in as owner on the host and open **Menu → Mewlink → Register device**.
2. Open the registration link, sign in to Mewlink, and choose a username and device name.
3. Open the device address (e.g., `https://link.mew.run/you/laptop`) on another device and sign in with your host's **local mew email and password** (connecting devices need no Mewlink account).

- Manage registered devices privately at `https://link.mew.run/you` (visible only to the account owner).
- Requirements: Keep the host awake, online, and running mew. Networks that block direct connections can prevent access; Mewlink registration and local mew sign-in remain separate.

[Remote access & alternatives](docs/guides/getting-started-en.md#remote-access) · [Connection validation scope](.mew/docs/development/remote-access.md#verification-and-remaining-gates)

## Documentation

| Topic | Start here |
| --- | --- |
| Open a folder, edit a document, review changes | [First steps](docs/guides/first-steps.md) |
| Everyday feature controls | [User guides](docs/guides/MOC.md) |
| Accounts, appearance, search, agents, skills, MCP | [Configuration](docs/configuration/MOC.md) |
| Server install, HTTPS, updates, recovery | [Deployment](docs/deployment/_deployment.md) · [Operations](docs/operations/MOC.md) |
| Architecture, contracts, verification | [Development](.mew/docs/development/MOC.md) |
| Features, work records, research, history | [Project knowledge](.mew/docs/AGENT.md) |

Detailed documentation is maintained in English (earlier locale guide paths remain for existing links). This README is also available in [한국어](README.ko.md), [日本語](README.ja.md), and [简体中文](README.zh-CN.md).

## Security

- **Authentication** — Salted password hashes, rate-limited login attempts, and automatic session invalidation on password change.
- **Authorization** — Server-enforced file and feature permissions, rechecked on active connections when access changes.
- **Transport & isolation** — Origin checks on state-changing requests and WebSockets; raw file views use sandboxing or separate origins.
- **Account data** — Workspace file APIs block server account data; stored GitHub tokens are encrypted and removed on account deletion.

Terminal and agent access uses the server OS user's permissions — keep owner credentials private. ([Security](docs/operations/security.md) · [Upgrading an existing installation](docs/configuration/accounts.md#upgrading-an-existing-installation))

## Development

Mew is an independent project owning its [AGENTS.md](AGENTS.md), [documentation rules](.mew/docs/README.md), and [decision records](.mew/docs/decisions/_decisions.md). Read [development setup](docs/development/getting-started.md) before changing code; agents start at [.mew/docs/AGENT.md](.mew/docs/AGENT.md) and follow [repository execution rules](.mew/docs/development/getting-started.md#execution-and-verification).

```bash
npm ci
npm run dev     # Private development UI, port 4999
npx tsc -b      # Type checks
npm test
npm run lint
npm run check:docs
```

- **Live `dist/` serving** — The server serves `dist/` directly, so a build immediately updates UI assets served by a running instance.
- **Build & Deploy selections** ([rules](docs/guides/project-setup.md#build-verification)) — Per-message composer selections override older saved rules: **Build on** runs `npm run build` (fix and recheck failures); **Build off** skips it; **Deploy on** authorizes the task's documented deployment after verification. Requests without selections keep the required-build default and do not authorize automatic deployment.
- **Server lifecycle** — Neither selection authorizes running the launcher or starting, stopping, or restarting the server; those require a separate explicit request.

## License

[Mew Source Available License 1.0](LICENSE) — source-available with commercial restrictions:

- **Permitted** — Personal and internal business use, including paid work and private modifications. You retain rights to your own documents, code, and output.
- **Restricted** — Selling Mew or modified versions, or offering them as paid hosting or SaaS, requires a separate commercial license (renaming or bundling does not remove these restrictions).
- **Ownership & prior rights** — The project owner retains commercial rights to owned or authorized code; third-party licenses and rights already granted for earlier MIT releases remain in effect.

[License decision](.mew/docs/decisions/0053-source-available-license.md) · [Contribution requirements](docs/development/contributing.md)
