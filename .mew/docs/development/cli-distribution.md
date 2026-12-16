---
title: "Single-Command Execution and Prebuilt Distribution"
description: "Defines mew-ide, no-argument command help, curl and PowerShell installation, managed Postgres, private control sockets, background/login startup, clean removal (mew remove / uninstall), Windows WSL, and the native Windows x64 CLI preview. Covers browser-first owner setup and host-side recovery, runtime distribution with pinned herdr-core, and update channel identity."
updated: "2026-12-08"
상위파일:
  - "architecture.md"
  - "../operations/cli-release.md"
---

## User Flow

Per [ADR 0231](../decisions/0231-unified-release-and-self-update-architecture.md), Mew distributes prebuilt installers and container images directly from unified `v<version>` GitHub Releases on `s-saens/mew` without publishing to npmjs.com. `apps/cli/` serves as the shared standalone launcher engine packed into `mew-cli-standalone.tar.gz`.

Installation uses defaults without asking for a workspace, port, or database connection. The launcher downloads the verified server, UI, dependencies, and terminal binaries, prepares browser prerequisites, and provisions [managed Postgres](managed-postgres.md) (on POSIX/WSL). Cloning the repository, building the app, installing Docker, and compiling native dependencies are not required for personal installations. Git operations still require Git; external AI providers retain their installation and authentication requirements.

The packaged runtime includes checksum-verified herdr-core and its upstream notices. It also includes the older multiplexer for existing session attachment. Docker images use the same runtime archive. The Termux source installation requires a separately compatible hc binary for Mew-managed CLI jobs. [Terminal backend decision](../decisions/0235-herdr-core-and-command-history.md).

The [curl bootstrap](shell-installation.md) (Linux, macOS, WSL 2) and [PowerShell bootstrap](shell-installation.md#windows-powershell-bootstrap) (native Windows x64) supply a pinned private Node 24 runtime and standalone CLI without host npm, install durable launcher commands (`mew` and `mew-ide` in `~/.local/bin`, or `mew.cmd` and `mew-ide.cmd` in `%LOCALAPPDATA%\mew-bootstrap`), register the launcher directory on `PATH` (unless `MEW_NO_MODIFY_PATH=1` or `-NoModifyPath` is passed), register login startup, and start Mew in the background. Inside existing WSL 2 and on native Windows, login registration uses a per-user Windows Task Scheduler task; native Linux uses a user systemd unit guarded by path conditions, bounded restart burst, and `RestartPreventExitStatus=78`; macOS uses a `RunAtLoad` LaunchAgent without unbounded `KeepAlive` respawning so deleting a workspace or installation cannot trigger an infinite respawn loop. `--foreground` retains terminal-owned execution and `--no-autostart` omits login registration. Source `./mew setup` remains the separate local-build route, and [Container deployment](../../../docs/deployment/container.md) provides the multi-arch `ghcr.io/s-saens/mew` OCI image with separated PostgreSQL via `compose.yaml`.

On a fresh installation, choose the administrator email and password in the browser. The [first-administrator contract](first-owner-setup.md) retains the private, locally armed setup capability; ordinary HTTP cannot enable enrollment. After successful creation, agent setup opens first; closing it opens a popup with **Mewlink**, **Tailscale**, and **Cloudflare Tunnel**. Owners can reopen agent setup from **Menu → Agent setup**. The same popup opens from **Menu → Mewlink**. Provider accounts, network permissions, and external sign-in remain under the user's control; installation does not silently register a remote account or expose the host publicly. [Remote access](remote-access.md) owns the provider controls and limits.

Run `mew` or `mew-ide` without arguments to list available commands, including on Termux. The source checkout shows its own command list with `./mew`; first-time setup is explicit with `./mew setup`. The curl and PowerShell installers explicitly start Mew during installation.

Existing accounts, registrations, and database contents are reused. Running `mew start` or `mew-ide start` again reopens the existing instance through private OS-user control (a mode-0600 Unix socket on POSIX or per-user Windows named pipe `\\.\pipe\mew-control-<hash>` on native Windows) instead of starting another server. `mew status` checks readiness, `mew stop` stops that instance without deleting data or disabling the next login's startup, and `mew disable-autostart` removes only Mew's login registration (`mew-ide` supports the exact same subcommands); `status`, `stop`, `disable-autostart`, and `remove` work even if the workspace directory was deleted, and on macOS `disable-autostart` also runs `launchctl bootout` when no daemon is active so stale legacy agents stop immediately without disturbing a running server. `mew remove` (alias `mew uninstall`, also supported by the Termux and source `./mew` launcher) performs full removal by default after interactive confirmation (refusing non-interactive runs unless `-y`/`--yes` is passed, and previewing with `--dry-run`): it stops the running daemon and managed Postgres, refuses to delete a `dataDir` still held by a live `server.lock` or `cli-host.lock`, unregisters login startup and native Windows scheduled-command tasks, removes marker-verified launchers/bootstrap directories/PATH entries, and deletes Mew data/config/local Postgres/state/cache unless `--keep-data` is specified. On native Windows, deleting the locked bootstrap directory containing the running `node.exe` is handed off to a detached post-exit PowerShell helper that re-verifies `.mew-bootstrap`. User workspace folders and unrelated commands or directories without Mew's ownership markers are never deleted. In foreground mode, Ctrl+C stops the owned host. Sleep and remote connectivity limits follow the remote-access contract.

## Execution Contract

`apps/cli` is the standalone launcher engine bundled into `mew-cli-standalone.tar.gz` (with `mew-ide` and `mew` entry points). It is not published to npmjs.com.

| Item | Boundary |
| --- | --- |
| Standalone launcher | `apps/cli/`, bundled as `mew-cli-standalone.tar.gz` in `v<version>` GitHub Releases |
| Supported runtime | Node.js major 24. Linux glibc 2.35 or later and macOS 15 or later, each on x64/arm64. Native Windows selects the win32 x64 archive; WSL 2 and OCI containers (`linux/amd64`, `linux/arm64`) use the Linux archives. |
| Executable distribution | `v<version>` releases in GitHub `s-saens/mew`, `mew-runtime-<platform>-<arch>.tar.gz`, and `ghcr.io/s-saens/mew:<version>` |
| Default working folder | The current folder where the command is run. Change with `--workspace` |
| Configuration | Reads XDG `mew/config.env` on POSIX or `%LOCALAPPDATA%/mew/config/config.env` on native Windows. CLI options and explicit environment variables take precedence. The working folder comes from the current run. |
| Persistent data | Precedence: `--data-dir` → explicit `MEW_DATA_DIR` → existing config.env → the platform data directory. The default is XDG data `mew/` on POSIX or `%LOCALAPPDATA%/mew/data` on native Windows. |
| Runtime storage | A durable sibling `<data-dir>.runtimes/<version>-<OS>-<arch>-node24`, outside account storage and temporary npx downloads. Override with `--cache-dir` |
| Database storage | Private sibling `<data-dir>.postgres` for managed Postgres. An explicit `DATABASE_URL` uses the external database. Native Windows uses an external connection if configured and otherwise starts without document databases. |
| Local access | Loopback `127.0.0.1`, default port 5000 with automatic fallback through 5019. Explicit ports fail on conflict; `--port 0` selects an available port |
| First owner | Browser creation through a locally armed one-time link. Explicit `--owner-email` retains temporary-password automation; ordinary HTTP cannot enable enrollment |
| Multiple existing owners | Startup requires an explicit [host-side owner selection](../../../docs/configuration/accounts.md#upgrading-an-existing-installation). The launcher never chooses between historical owners. |
| Browser | Opens the local address after the server is listening, including a private setup fragment when needed. `--no-open` skips opening; terminal output contains only the base address |
| Installer bridge | `--installer` disables browser opening and reserves stdout for readiness records. A private stdin request reopens or refreshes setup; other output goes to stderr |

For an existing owner, before starting the server it saves that owner's `user-ui-state.json` working folder as the folder for this run. A newly created browser owner receives the initial folder after the account claim. Other accounts' folders, accounts, conversations, and permissions are preserved. If an existing clone used `.data/` inside the repository, specify `--data-dir /절대/기존/mew/.data` explicitly. Arbitrary `.data/` found in the working folder is not automatically treated as account storage.

`apps/cli/src/lock.mjs` prevents duplicate launcher runs against the same data, and `server/instance-lock.ts` ensures the source server and CLI host own a shared `DATA_DIR/server.lock`. Locks held by live PIDs are not taken over, and locks for dead PIDs are recovered under a separate recovery lock. On exit, only the lock matching its own token is deleted. The CLI does not start if the XDG `mew.pid` from the previous version `./mew` is still running. Older manually started versions without pidfiles are outside automatic detection, so users must stop them before switching. The launcher does not forcibly stop existing servers.

## Download and Package Boundaries

After comparing the target file checksum in `SHA256SUMS` against the actual bytes, the archive is extracted in a temporary folder in the user cache. Absolute paths, parent-directory escapes, links outside the package, device files, and excessive sizes are rejected, while internal npm executables and relative workspace links are preserved. After checking the manifest's version, platform, architecture, Node major, entry point, and required files, the directory is made available atomically. Concurrent downloads reuse a single completed cache. Failed downloads clean up their temporary folders.

The archive cache for an already verified version is reused without another archive download. If the cache is corrupted, users are instructed to delete only that executable distribution's folder, without deleting account data or user projects. Checksums verify release transfer integrity; they are not signatures that independently establish whether the provider's account has been compromised.

Normal launch and unattended startup run the verified runtime directly. Chromium preparation is a contributor-only step for isolated UI tests. [Test prerequisites](browser-dependencies.md).

The POSIX daemon exposes only a private local socket in a mode-0700 control directory, with a mode-0600 socket. When the state path exceeds the Unix socket address limit, the CLI uses a short socket path in a mode-0700 directory under /tmp and verifies that the current OS user owns that directory. A repeated launch asks the host to rotate a pending setup capability through its existing IPC and opens the returned URL without writing it to logs or disk. The control endpoint and managed database live outside account data so provisioning does not make a fresh installation look like damaged account storage. Startup uses pinned installed files and never executes `npx` or selects a newer version at login.

The runtime then starts `server/cli-host.js` as a separate process. IPC in `cli-host.ts` carries listener addresses, the private first-owner setup URL and refresh requests, public remote status, and explicit legacy owner-creation responses. It does not send registration keys or login-session tokens. The raw setup capability travels only to the trusted launcher and browser, not ordinary logs. The [first-administrator contract](first-owner-setup.md) defines the installer stdin/stdout protocol. Parent termination, IPC disconnection, and SIGINT/SIGTERM cause the host to shut down.

The launcher sets `MEW_DISTRIBUTION=release` and passes its installation channel and version to the host. Installation identity travels with the launcher through background and login startup. A curl installation stays on the GitHub release channel, while an npm installation follows the npm registry, including npm on Windows. The Windows setup wizard follows its own releases. The [app update contract](../features/appearance-accounts-operations/application-updates-and-operations.md#mew-version-checks-by-installation-method) defines version checks, installer guidance, and which actions the server permits.

## Verification and application

Isolated fixtures check CLI downloads, caching, escape links, duplicate launches, owner creation, conflicts, cancellation, working folders, actual readiness events, remote status filtering, runtime source transformation, worker/import/export handling, exclusion of personal files, and blocking release operations. Native loading, supported platforms, and actual external connectivity checks in the [release procedure](../operations/cli-release.md) are separate gates.

The implementation work record distinguishes local checks from clean-platform installation, OS login/reboot acceptance, and publication. Until the matching runtime release and npm package are published and accepted on supported hosts, these commands describe the delivery contract rather than an available public installer.

## Documentation and product resources

The built-in documentation skill includes the original text, shared references, pinned external skills, and licenses from `resources/skills/`, and Mewpet MCP help includes `resources/help/`. Project knowledge `.mew/docs` and tasks, freeform documents, and production source materials `assets/` are not included in the product runtime. The app's `public/mewcat` contains the final files read by the manifest. Cargo manifests, lockfiles, and Rust source needed to verify native helper versions and sources are included; test fixtures, local vendor directories, and target directories are excluded.
