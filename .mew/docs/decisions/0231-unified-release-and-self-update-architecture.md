---
title: "0231 — Unify release tags, launcher self-updates, native Windows daemon parity, and container distribution"
description: "Unifies GitHub release tags to vX.Y.Z for latest-based shell and PowerShell installers, plans launcher-supervised GUI one-click updates and native Windows daemon parity, and establishes a Docker/Podman OCI image strategy with separated Postgres."
status: accepted
created: "2026-12-02"
updated: "2027-01-02"
partiallySupersedes:
  - 0212-installation-channel-updates.md
extends:
  - 0219-windows-native-cli-preview.md
  - 0220-windows-powershell-bootstrap.md
extendedBy:
  - 0317-publish-the-verified-build.md
revisits:
  - ../history/decisions/0111-mew-native-deployment-and-supervisor.md
---

# Unify release tags, launcher self-updates, native Windows daemon parity, and container distribution

## Context

Mew's packaged installation paths evolved separately across curl, npm (`npx mew-ide`), PowerShell (`install.ps1`), the Windows setup wizard, and Termux:

1. **Fragmented release tags and pinned installers**: CLI releases used `mew-cli-v<version>`, `install.sh` pinned `MEW_INSTALL_VERSION_DEFAULT`, and public guides referenced version-specific URLs (`.../releases/download/mew-cli-v0.1.5/install.sh`). Auxiliary releases could also displace GitHub's `latest` pointer if not marked non-latest.
2. **Manual packaged updates**: Because `apps/cli` pins the runtime version to the CLI's own `package.json` version and `launcher.mjs` starts `server/cli-host.js` once without a supervisor swap loop, packaged installs (`curl`, `install.ps1`, `npx mew-ide`) cannot perform GUI one-click updates and must tell users to stop Mew and re-run an external installer.
3. **Asymmetric native Windows lifecycle**: Native Windows (`install.ps1` and `npx mew-ide --native-windows`) runs only in the foreground without background daemon control or login autostart, creating a different installation and update experience from Linux, macOS, and WSL.
4. **No official container path**: Self-hosting operators who manage services with Docker or Podman currently have no published OCI image; the legacy `app` service in `docker-compose.yml` was paused by historical ADR 0111 when the original Dockerfile was removed.

## Decision

Adopt a three-stage distribution and update architecture tracked in the [unified release and self-update plan](../work/unified-release-and-self-update.md):

### Stage 1 — Unified `vX.Y.Z` release tags, Termux integration, npm retirement, and `latest`-based installers (implemented)

- Publish unified Mew releases under `v<version>` tags (for example `v0.2.0`) as GitHub's official `latest` release, containing all five platform runtime archives (`linux-x64`, `linux-arm64`, `darwin-x64`, `darwin-arm64`, `win32-x64`), `mew-cli-standalone.tar.gz`, `install.sh`, `install.ps1`, `mew-source.tar.gz`, `install-termux.sh`, and `SHA256SUMS`.
- Retire npmjs.com / `npx mew-ide` distribution (which had never been published) while keeping `apps/cli` intact as the shared standalone launcher engine packed into `mew-cli-standalone.tar.gz` for `install.sh`, `install.ps1`, and the Windows setup wizard.
- Keep auxiliary releases that have independent signing or packaging lifecycles (such as `mew-windows-v<version>`) marked `--latest=false` so `/releases/latest/download/install.sh`, `install.ps1`, and `install-termux.sh` always resolve the newest stable Mew release.
- Remove hardcoded version pinning from `install.sh` and `install-termux.sh`. All three installers (`install.sh`, `install.ps1`, `install-termux.sh`) discover the latest stable release automatically by default while retaining explicit version overrides (`MEW_INSTALL_VERSION` / `-Version`). Keep backward-compatible discovery for already-published `mew-cli-v*` and `mew-termux-v*` releases.

### Stage 2 — Decoupled runtime pointer, launcher-supervised GUI self-updates, Termux GUI self-update, and native Windows daemon parity (implemented)

- Decouple the active runtime version from the CLI package version by storing a `current-runtime.json` pointer under `<cacheDir>/` and launching `max(cliVersion, currentRuntimeVersion)` (falling back to the bundled CLI version when no newer runtime is selected).
- Turn the parent launcher (`apps/cli/src/launcher.mjs`) into a lightweight swap-and-rollback supervisor around the `fork()`ed `server/cli-host.js` child:
  1. When the owner triggers a GUI update (`POST /api/mew-actions/update/run`), the host writes `update-job.json` (`running`) and sends an IPC `mew-update-request` to the parent launcher.
  2. The parent launcher downloads, verifies (`SHA256SUMS`), and extracts the target runtime into an isolated sibling directory `<cacheDir>/<new-version>-<platform>-<arch>-node24` while the existing host continues serving normally (zero downtime if staging fails).
  3. Once staged and verified, the parent acknowledges `switching: true`, cleanly stops the old host after HTTP response flush, atomically writes `current-runtime.json`, spawns the new runtime, and waits for its `ready` IPC signal. If startup fails or exits before readiness, the launcher automatically reverts `current-runtime.json` to the previous verified version, restarts it, and records the rollback error in `update-job.json`.
- Add matching GUI self-update support for Termux installs (`runTermuxReleaseUpdate` in `server/runMewUpdate.ts`): verifies `mew-source.tar.gz` against `SHA256SUMS`, stages and builds in `~/.local/opt/mew-termux-<version>` while the old server stays online, atomically swaps `$PREFIX/bin/mew`, and automatically rolls back on startup failure.
- Bring native Windows (`install.ps1` and `--native-windows`) to background daemon, private per-user Windows named pipe (`\\.\pipe\mew-control-<hash>`), `status`/`stop`/`disable-autostart` CLI actions, and per-user Windows Task Scheduler login autostart parity with POSIX so all host platforms share one installation and management flow.

### Stage 3 — Official multi-arch Docker / Podman OCI image with separated PostgreSQL (implemented)

- Publish an official multi-arch OCI image (`linux/amd64`, `linux/arm64`) at `ghcr.io/s-saens/mew` tagged with `:<version>`, `:<major>.<minor>`, and `:latest` (stable tags only) from the `container` job in `.github/workflows/cli-release.yml`, reusing the verified `mew-runtime-linux-{x64,arm64}.tar.gz` archives via `Dockerfile --target release` (with `--target source` available for local repository builds).
- Run the container as a non-root user (`mew`, UID/GID `1000`) under `tini`, strip `@embedded-postgres` from the image, provide explicit persistent mounts (`/data` for account data, `HOME`, XDG config, and agent CLIs; `/workspace` for user projects), and print the first-owner `#setup=` URL on fresh `/data` via `docker-entrypoint.sh`.
- Separate PostgreSQL into a companion `compose.yaml` service (`postgres:16-alpine`) preserving `mew_pgdata` and `npm run db:up` loopback compatibility, while keeping standalone `docker run` / `podman run` working without PostgreSQL (document databases remain optional).
- Identify containerized deployments via `MEW_INSTALL_CHANNEL=container` (with `mew-runtime.json` version fallback). In the Updates modal, Mew updates check unified `v<version>` GitHub Releases and show container image pull/recreate guidance in the `!` popover (respecting OCI immutability), while agent CLIs installed under `/data` remain GUI-updatable.

## Alternatives and consequences

- **Publishing duplicate `latest`-named asset files alongside versioned filenames**: Unnecessary because Mew's release assets already use stable unversioned filenames (`install.sh`, `install.ps1`, `mew-runtime-<platform>-<arch>.tar.gz`, `SHA256SUMS`). Unifying tags to `v<version>` makes GitHub's native `/releases/latest/download/<asset>` URLs work with zero duplicate uploads.
- **In-place self-replacement by the running Node server**: Risky on every OS and broken by Windows file locks; a crash mid-update leaves the installation unrecoverable. Parent-launcher IPC swap with side-by-side versioned directories avoids in-place mutation, works across POSIX and Windows, and enables automatic rollback.
- **Embedding PostgreSQL inside the Mew OCI image**: Violates single-process container hygiene, complicates signal handling and database upgrades, and bloats the image. Separating PostgreSQL into `compose.yaml` keeps both standalone `docker run` and full Compose stacks simple and standard.
- **Consequences**:
  - Stage 1 requires updating workflow triggers, runtime/installer download URLs, standalone bundler checks, and release-update tests to `v<version>` while preserving backward-compatible lookup of existing `mew-cli-v0.1.5`.
  - Stage 2 introduces a runtime pointer schema, launcher IPC protocol extensions, rollback verification tests, and Windows named-pipe/Task Scheduler daemon tests before GUI one-click packaged updates are enabled.
  - Stage 3 introduces container build/publish CI jobs, non-root volume permission tests, and Docker/Podman deployment documentation before advertising container support.

## Decision notes

- Partially supersedes: [ADR 0212](0212-installation-channel-updates.md) (unified `vX.Y.Z` release tags and planned launcher-supervised GUI self-updates for packaged installs)
- Extends: [ADR 0219](0219-windows-native-cli-preview.md) and [ADR 0220](0220-windows-powershell-bootstrap.md) (unified `vX.Y.Z` tags and planned native Windows background daemon, login autostart, and GUI self-update parity)
- Extended by: [ADR 0317](0317-publish-the-verified-build.md) (a dispatched run on `main` creates the tag and publishes its own verified files)
- Revisits: [Historical ADR 0111](../history/decisions/0111-mew-native-deployment-and-supervisor.md) (satisfies the ADR requirement for reintroducing an official container image with validated boundaries)
