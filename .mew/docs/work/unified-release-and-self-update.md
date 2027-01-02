---
title: "Unified release, launcher self-update, and container rollout plan"
description: "Phased implementation plan and verification record for ADR 0231: Stage 1 unified vX.Y.Z releases and latest installers, Stage 2 launcher-supervised GUI self-updates and native Windows daemon parity, and Stage 3 Docker/Podman OCI distribution."
created: "2026-12-02"
updated: "2027-01-02"
---

# Unified release, launcher self-update, and container rollout plan

This record tracks the three-stage implementation of [ADR 0231](../decisions/0231-unified-release-and-self-update-architecture.md). Owning contracts remain in [CLI distribution](../development/cli-distribution.md), [shell installation](../development/shell-installation.md), [CLI releases](../operations/cli-release.md), and [application updates and operations](../features/appearance-accounts-operations/application-updates-and-operations.md).

## Stage 1 — Unified `vX.Y.Z` release tags, Termux integration, npm retirement, and `latest`-based installers (implemented locally; publication gate pending)

### Scope

1. Unify `.github/workflows/cli-release.yml` to trigger on `v*` tags matching `apps/cli/package.json` and publish as GitHub's `latest` release (`--latest`) with all five runtime archives, `mew-cli-standalone.tar.gz`, `install.sh`, `install.ps1`, `mew-source.tar.gz`, `install-termux.sh`, and `SHA256SUMS` (10 verified artifacts). Remove the unused npm publish job/input (keeping `apps/cli` as the standalone launcher engine).
2. Update `.github/workflows/windows-installer-release.yml` to verify the matching `v<version>` source tag and pass `--latest=false` on `gh release create` so separate signed EXE releases never override `/releases/latest`.
3. Remove hardcoded `MEW_INSTALL_VERSION_DEFAULT` from `install.sh` and hardcoded release pins from `install-termux.sh`. Resolve the newest release tag dynamically via HTTPS redirect of `https://github.com/s-saens/mew/releases/latest` (avoiding GitHub API rate limits and `jq` dependencies, remaining macOS Bash 3.2 compatible, and accepting both `v<version>` and legacy `mew-cli-v*` / `mew-termux-v*` tags). Keep explicit `MEW_INSTALL_VERSION` pinning (accepting `X.Y.Z` or `vX.Y.Z`).
4. Update `install.ps1` to discover unified `v<version>` releases containing the required Windows assets and download from `/releases/download/v<version>`, retaining `-Version` / `MEW_INSTALL_VERSION` overrides.
5. Update runtime and installer download URLs (`apps/cli/src/runtime.mjs`, `apps/cli/src/windows-bootstrap.mjs`, `apps/windows-installer/build.mjs`), standalone bundler checks (`apps/cli/tools/bundle-standalone.mjs`), and `server/mewReleaseUpdate.ts` (retiring the `npm` channel and unifying `curl`, `powershell`, and `termux` onto `v<version>` with backward-compatible fallback for legacy `mew-cli-v*` / `mew-termux-v*`).
6. Update public install commands in `README.md`, `apps/cli/README.md`, `docs/guides/getting-started-*.md`, and owning `.mew/docs/` contracts to use `/releases/latest/download/install.sh`, `/releases/latest/download/install.ps1`, and `/releases/latest/download/install-termux.sh`.

### Stage 1 acceptance gates

- Local unit and fixture tests pass across `apps/cli/test/`, `apps/windows-installer/installer.test.mjs`, `server/mewReleaseUpdate.test.ts`, `server/mew-release-actions.test.ts`, `server/release-runtime.test.ts`, `server/updates.test.ts`, and `server/updates-ui.test.ts`.
- `npm run build` and doc description/link checks pass with zero errors in changed docs.
- Separate publication gate (maintainer-triggered, not run by agents): publish a new `v<version>` tag via CI and verify `/releases/latest/download/install.sh`, `install.ps1`, and `install-termux.sh` on clean POSIX, Windows x64, and Termux hosts.

## Stage 2 — Unified launcher GUI one-click updates, Termux GUI self-update, and native Windows daemon parity (implemented locally; clean-host acceptance pending)

### Scope

1. **Runtime pointer decoupling** (`apps/cli/src/runtime.mjs`, `apps/cli/bin/mew.mjs`):
   - Added `<cacheDir>/current-runtime.json` (schema with `version`, `previousVersion`, `updatedAt`) with atomic temp-file-and-rename persistence and `resolveLaunchVersion({ cliVersion, cacheDir })` selecting `max(cliVersion, currentRuntimeVersion)`.
2. **Launcher IPC hot-swap and automatic rollback** (`apps/cli/src/launcher.mjs`, `server/supervisedUpdate.ts`, `server/cli-host.ts`, `server/mewUpdate.ts`, `server/api.ts`):
   - Enabled `POST /api/mew-actions/update/run` and `canUpdate: true` for launcher-supervised packaged channels (`curl`, `powershell`, `windows`) when `MEW_SUPERVISED_UPDATE=1` registers the IPC bridge in `server/cli-host.ts`.
   - Parent launcher stages and verifies the target runtime archive (`SHA256SUMS`) into `<cacheDir>/<version>-<platform>-<arch>-node24` while the active host continues serving (zero downtime on staging failure).
   - Once verified, parent acknowledges `switching: true`, cleanly stops the old host after HTTP response flush, atomically updates `current-runtime.json`, spawns the new host, and writes shared `update-job.json` (`succeeded`) once `ready` IPC arrives.
   - If the new host exits or fails before `ready`, the launcher automatically restores `current-runtime.json` to the previous version, restarts the previous runtime, and records a clear rollback error in `update-job.json` (`failed`).
3. **Termux GUI self-update** (`server/mewUpdate.ts`, `server/api.ts`, `server/runMewUpdate.ts`):
   - Enabled `canUpdate: true` for Termux installs (`channel === 'termux'`).
   - Added `runTermuxReleaseUpdate()` to fetch `latestMewReleaseInfo('termux')`, verify `mew-source.tar.gz` against `SHA256SUMS`, stage and build in a sibling `~/.local/opt/mew-termux-<version>` directory while the old server stays online, stop the old server, atomically swap `$PREFIX/bin/mew`, start the new server, and automatically roll back the launcher and restart the previous server on startup failure.
4. **Native Windows daemon & login autostart parity** (`apps/cli/src/options.mjs`, `apps/cli/src/daemon.mjs`, `apps/cli/src/startup.mjs`, `apps/cli/src/launcher.mjs`, `apps/cli/bin/mew.mjs`):
   - Extended `controlPath` and daemon IPC to use per-user Windows named pipes (`\\.\pipe\mew-control-<hash>`) with graceful IPC shutdown (`control.setShutdown`).
   - Added per-user Windows Task Scheduler registration (`windowsTaskStartupDefinition` in `startup.mjs`) preserving `--service`, `--native-windows`, and `--install-channel`.
   - Allowed `start|stop|status|disable-autostart` actions anywhere in CLI arguments so `mew-ide.cmd` (`--native-windows %*`) supports full daemon/autostart management identically to Linux, macOS, and WSL.

### Stage 2 acceptance gates

- Local fixture tests (`apps/cli/test/self-update.test.mjs`, `apps/cli/test/daemon.test.mjs`, `apps/cli/test/unattended-launch.test.mjs`, `apps/cli/test/termux-install.test.mjs`, `server/mew-release-actions.test.ts`, `server/mewReleaseUpdate.test.ts`, `server/mewUpdate.test.ts`, `server/updates-ui.test.ts`) pass.
- Clean-host acceptance on Linux, macOS, WSL 2, native Windows x64, and Android Termux remains pending before public rollout claims.

## Stage 3 — Official Docker / Podman OCI image and Compose stack (implemented locally; CI publication & live daemon smoke test pending)

### Scope

1. **Multi-arch OCI image** (`Dockerfile`, `.dockerignore`, `docker-entrypoint.sh`, `.github/workflows/cli-release.yml`):
   - Multi-stage `Dockerfile` on `node:24-bookworm-slim` with `tini`, `tmux`, `git`, `curl`, `ca-certificates`, non-root user `mew` (UID/GID `1000`), `--target release` (extracts verified `mew-runtime-linux-<arch>.tar.gz` and strips `@embedded-postgres`), and `--target source` (local repo build).
   - `docker-entrypoint.sh` verifies `/data` writability, persists `HOME` and XDG config/cache/state under `/data`, configures `git safe.directory '*'`, and prints the first-owner `#setup=<token>` link via `node /app/server/usersCli.js setup --json` on fresh `/data`.
   - Added `container` job to `.github/workflows/cli-release.yml` verifying Linux runtime checksums, running a live `linux/amd64` container smoke test, and pushing multi-arch (`linux/amd64,linux/arm64`) images to `ghcr.io/<owner>/mew:<version>`, `:<major>.<minor>`, and `:latest` (stable releases).
2. **Compose with separated PostgreSQL** (`compose.yaml`, replacing obsolete `docker-compose.yml`, and `.env.example`):
   - Runs `postgres:16-alpine` (preserving `mew_pgdata`, `MEW_PG_PASSWORD:-mew_dev_password`, and loopback `127.0.0.1:55432:5432` for `npm run db:up`) alongside `ghcr.io/s-saens/mew:${MEW_IMAGE_TAG:-latest}` bound to `127.0.0.1:5000:5000` with explicit `/data` and `/workspace` mounts.
3. **Update UX for containers** (`server/mewReleaseUpdate.ts`, `server/mewUpdate.ts`, `server/api.ts`, `server/updates.ts`):
   - Recognizes `MEW_INSTALL_CHANNEL=container` (with `mew-runtime.json` version fallback), checks unified `v<version>` GitHub releases containing `SHA256SUMS` and `mew-runtime-linux-<arch>.tar.gz`, keeps `canUpdate: false`, rejects automated update API calls with `CONTAINER_UPDATE_MESSAGE`, and surfaces concise `docker compose pull && docker compose up -d` guidance in the Updates modal `!` popover while `/data` agent CLIs remain GUI-updatable.
4. **Documentation & `mew.run` homepage**:
   - Created public container guide (`docs/deployment/container.md`) and updated `docs/deployment/_deployment.md`, `docs/deployment/native.md`, `docs/operations/deployment.md`, `README.md`, `docs/guides/getting-started-en.md`, `docs/guides/getting-started-ko.md`, and internal wiki contracts.
   - Updated `mewlink` (`mew.run` homepage: `public/homepage/index.html`, `public/homepage/styles.css`, `src/homepage.ts` `styles-v7.css`, `test/homepage.test.ts`, `test/homepage.browser.test.ts`) to use `/releases/latest/download/` installers, remove retired npm wording, show native Windows PowerShell one-liner, and add the 5th `Docker` platform tab.

### Stage 3 acceptance gates

- Local unit/contract tests (`server/container-distribution.test.ts`, `server/mewReleaseUpdate.test.ts`, `server/release-runtime.test.ts`, `docker compose config --quiet`, `sh -n docker-entrypoint.sh`) and `mewlink` unit + Playwright browser tests (desktop + mobile 320px–1440px) pass.
- Live `docker build` / `docker run` smoke test on a host with an active Docker/Podman daemon and CI GHCR publication (`ghcr.io/s-saens/mew`) remain separate acceptance gates.

## Verification

- 2026-12-02 (Stage 1 + Termux integration + npm retirement + Stage 2):
  - `npm test --prefix apps/cli`: 82 passed, 1 skipped (optional live bundled PostgreSQL test), 0 failed — covering dynamic `/releases/latest` redirect resolution for `install.sh` and `install-termux.sh`, `mew-source.tar.gz` + `install-termux.sh` standalone/workflow assertions, `current-runtime.json` pointer precedence, supervised hot-swap success, zero-downtime staging failure, automatic rollback on pre-ready crash, Windows named-pipe IPC, and Windows Task Scheduler startup registration.
  - `apps/windows-installer/installer.test.mjs`: all Linux-runnable tests passed; Windows PowerShell 5.1 tests run on the Windows CI runner.
  - Server tests (`server/mewReleaseUpdate.test.ts`, `server/mewUpdate.test.ts`, `server/mew-release-actions.test.ts`, `server/updates.test.ts`, `server/updates-ui.test.ts`, `server/release-runtime.test.ts`) verified for npm removal, Termux unified `vX.Y.Z` preference, and supervised packaged GUI update bridge.
  - Full `npx tsc -b`, `npx oxlint`, `npm run build`, `bash -n install.sh install-termux.sh`, and documentation checks verified after final edits.
  - No GitHub release tags were pushed, no CI workflows were dispatched, and no running Mew instance was started, stopped, or restarted.
- 2026-12-02 (Stage 3 container packaging, docs, and `mew.run` homepage):
  - `node --test server/mewReleaseUpdate.test.ts server/release-runtime.test.ts server/container-distribution.test.ts server/mew-release-actions.test.ts server/updates.test.ts server/updates-ui.test.ts`: verified container channel release matching, `mew-runtime.json` fallback, `CONTAINER_UPDATE_MESSAGE`, `Dockerfile`/`compose.yaml`/`docker-entrypoint.sh`/`.github/workflows/cli-release.yml` contracts.
  - `docker compose config --quiet`, `sh -n docker-entrypoint.sh`, and `node server/release-runtime.ts --output release-runtime` succeeded (producing `mew-runtime-linux-x64.tar.gz`). Live `docker build` / `docker run` was skipped locally because Docker Desktop's WSL daemon was disconnected (`driver not connecting`); CI runs the live `linux/amd64` container smoke test in the `container` job.
  - `mewlink`: `npm run build`, `npm run check`, `npx vitest run test/homepage.test.ts` (3/3 passed), and `node --test test/homepage.browser.test.ts` (5/5 passed across 1440px, 768px, 390px, and 320px viewports with 5 single-row platform tabs and zero horizontal overflow). Production `mew.run` deployment was deferred because `mewlink` contains unrelated uncommitted `notification-host` Worker changes in its working tree.
  - `node server/document-descriptions.ts --check --all --repository`: 812 descriptions, 0 errors; zero link errors in created or edited docs.
- 2026-12-02 (`v0.1.6` CI release & `v0.1.7` container smoke-test fix):
  - `v0.1.6` unified release passed all 7 upstream jobs (`metadata`, `standalone`, 4 POSIX `runtime` jobs, `windows-native / native (x64)`) and published the immutable `v0.1.6` GitHub Release assets, while `container` failed in the smoke test because the workflow bind-mounted a `runner`-owned (`uid 1001`) `chmod 777` host directory without `--user "$(id -u):$(id -g)"` (`protectDirectory` enforces `chmod 0700` on `DATA_DIR` as `mew` `uid 1000`), and `docker-entrypoint.sh` silenced `usersCli.js` stderr.
  - Updated `docker-entrypoint.sh` to enforce `0700` ownership on `DATA_DIR` upfront and surface `usersCli.js` failures, updated `.github/workflows/cli-release.yml` to smoke-test both a named volume (default `uid 1000`) and a `--user "$(id -u):$(id -g)"` bind mount with container log diagnostics on failure, and bumped `apps/cli` to `0.1.7` so `v0.1.7` publishes the complete release + multi-arch GHCR images without mutating `v0.1.6`.
- 2026-12-02 (`v0.1.8` macOS ARM64 runner fallback):
  - `v0.1.7` passed Linux x64/arm64, macOS x64, standalone, and `windows-native / native (x64)`, while `runtime (macos-15, darwin, arm64)` was cancelled twice during GitHub runner queue provisioning before any step ran (`release` and `container` skipped). Switched the `darwin` `arm64` matrix entry in `.github/workflows/cli-release.yml` from `macos-15` to `macos-14` and bumped `apps/cli` to `0.1.8`.
- 2026-12-02 (`v0.1.9` `macos-26` ARM64 runner update):
  - `v0.1.8` rejected `macos-14` immediately (`The configuration 'macos-14-arm64-us-default' is not supported`, retired Nov 2026). Switched the `darwin` `arm64` runner in `.github/workflows/cli-release.yml` to `macos-26` (GA Apple Silicon runner) and bumped `apps/cli` to `0.1.9`.
- 2026-12-02 (`v0.1.10` container workspace volume & preflight fix):
  - `v0.1.9` passed all 7 upstream jobs + `release` (publishing `v0.1.9` assets on `macos-26`), while `container` caught `EACCES: permission denied, mkdir '/workspace/docs'` in `mew-smoke-live` because the workflow mounted a `runner`-owned (`uid 1001`) host directory to `/workspace` without `--user "$(id -u):$(id -g)"`.
  - Updated `docker-entrypoint.sh` to check `$WORKSPACE_DIR` writability upfront with UID guidance, updated `.github/workflows/cli-release.yml` to pair `mew-smoke-data:/data` with `mew-smoke-workspace:/workspace` for default `uid 1000` smoke testing (while keeping host bind-mounts under `--user "$(id -u):$(id -g)"`), and bumped `apps/cli` to `0.1.10`.
- 2026-12-02 (`v0.1.11` container first-owner setup ordering fix):
  - `v0.1.10` passed all 7 upstream jobs + `release`, and `mew-smoke-live` booted HTTP `200`, then failed `grep -F '#setup='` because `docker-entrypoint.sh` created `/data/{home,config,share,state,cache}` before calling `usersCli.js setup --json`, causing `hasExistingInstallationData()` to seal setup as an existing installation on fresh volumes.
  - Moved the `usersCli.js setup --json` step in `docker-entrypoint.sh` ahead of creating `/data` XDG subdirectories, added failure log output around the smoke-test `#setup=` check, added a regression ordering assertion in `server/container-distribution.test.ts`, and bumped `apps/cli` to `0.1.11`.
- 2027-01-02 (`v0.1.19` release):
  - A dispatched run on `main` before tagging exposed two blockers: runtime packaging included a build-only Vite plugin, and a CLI test assumed `PATH` casing on Windows. Both were fixed before the tag, so no version was abandoned.
  - Windows ARM64 packaging, which is outside the release, now uses the x64 herdr-core. Packaging waits for its parallel steps before cleanup, so the original error stays visible.
  - The [tag run](https://github.com/s-saens/mew/actions/runs/53168910001) passed every POSIX and Windows x64 job and published the release. Clean-host installation and in-app updating were not exercised.
- 2027-01-02 (publish from one verified run):
  - Implemented [ADR 0317](../decisions/0317-publish-the-verified-build.md) after measuring the v0.1.19 release: 28 minutes of checks on `main`, then 29 minutes for the tag run, including 8 minutes 28 seconds of cache upload after the image was public.
  - `server/release-runtime.test.ts` runs the version step against a real Git remote: publishing from another branch, an unused version, the same commit, and a taken version. The workflow, container, and release asset tests and `actionlint` 1.7.12 pass.
  - Not yet run on GitHub. The `cli-release` environment still allows only tags, so a maintainer must allow `main` first.
