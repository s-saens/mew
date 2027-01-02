---
title: "Unified GitHub Releases and Standalone Installers"
description: "Release procedure for unified vX.Y.Z GitHub Releases, standalone CLI launcher, curl, PowerShell, and Termux installers, platform archives, and the Windows setup wizard. Covers publishing from one verified run, immutable assets, native Windows x64 and ARM64 checks, and clean-host acceptance."
updated: "2027-01-02"
상위파일:
  - "../../../docs/deployment/native.md"
  - "../development/cli-distribution.md"
---

## Distribution Structure

Usage follows the [CLI Distribution Contract](../development/cli-distribution.md) and [ADR 0231](../decisions/0231-unified-release-and-self-update-architecture.md). All prebuilt executables and installers are published to GitHub Releases on `s-saens/mew` (Mew does not publish to npmjs.com; `apps/cli/` is kept as the standalone launcher engine). Unified runtime/CLI/Termux release tags use `v<version>` and carry the GitHub `--latest` marker so `/releases/latest/download/install.sh`, `/releases/latest/download/install.ps1`, and `/releases/latest/download/install-termux.sh` always resolve to the newest stable release. Historical preview releases (`mew-cli-v0.1.5`, `mew-termux-v*`) remain on GitHub for backward compatibility.

The [shell installation](../development/shell-installation.md), PowerShell installation, and Termux installation use the same unified release without npm. Run `node apps/cli/tools/bundle-standalone.mjs --output artifacts` after installing the CLI's locked dependencies. It emits `mew-cli-standalone.tar.gz`, `install.sh`, `install.ps1`, `install-termux.sh`, and their `.sha256` files. The bundle contains the CLI and complete production dependency closure; preserve licenses and notices. Neither `install.sh` nor `install-termux.sh` may hardcode a default version pin; they discover the latest release dynamically unless `MEW_INSTALL_VERSION` is specified. `install.ps1` discovers a complete stable `v<version>` Windows release. Review both installers' pinned Node downloads and official hashes when updating Node.

Runtime production dependencies include the pinned embedded Postgres distribution and its platform binary package where available. Preserve their bundled licenses and notices. Verify executable version checks and a fresh private cluster on hosts that provision managed Postgres. Verify relaunch, data preservation, and explicit external `DATABASE_URL` use. The native Windows preview uses an external connection for document databases. The [managed Postgres contract](../development/managed-postgres.md) owns storage and lifecycle.

`server/release-runtime.ts` prepares the prebuilt `dist/`, server, shared sources, and workspace packages in a separate temporary directory. It converts TypeScript to JS and adjusts relative imports, child worker paths, package exports, and JSON import attributes. After separately installing production dependencies, it actually loads node-pty, node-datachannel, and the speech runtime sherpa-onnx-node, and checks the tmux helper and shared package imports. oxlint is a production dependency because the server's code checking feature uses it. Modules under `server/` that only the Vite build or release tooling loads are listed in `EXCLUDED_RUNTIME_FILES`; add new ones there, since they may import sources the archive omits.

OS-specific binaries from the official [tmux-builds v3.7c](https://github.com/tmux/tmux-builds/releases/tag/v3.7c) are checked against pinned SHA-256 hashes and included as `bin/tmux`. Linux binaries use upstream static builds; macOS binaries may depend only on system libraries. The upstream license archive, sources, origins, and hashes are preserved together in `notices/tmux/`. npm dependencies' own license files are also retained in runtime node_modules.

The separate native Windows check builds experimental executables. Its packager verifies the x64/arm64 zip files from [psmux v3.4.0](https://github.com/psmux/psmux/releases/tag/v3.4.0) against pinned SHA-256 hashes and uses Windows system tar to extract only `psmux.exe` into `bin/`. `native/windows/process-host.cpp` is compiled with MSVC and included in the executable distribution. `notices/psmux/` preserves the checksum-pinned original MIT text, modified crate notices, Cargo.lock, and a complete `.crate` source archive containing the original notices for 247 locked dependencies. `dependencies.json` records declared licenses, selected permitted licenses, origins, and hashes; packaging stops if a license cannot be selected from the reviewed list.

Internal Windows workspace links are recorded in `runtime-links.json` instead of including symlinks in the archive. The CLI restores only verified `packages/` targets as junctions without administrator privileges. The overall design and current verification scope follow the [Windows Native Contract](../development/windows-native.md).

The runtime manifest declares `browserDependencies: "server/browser-dependencies.js"`, and packaging includes that required installer with the pinned Playwright tooling. CLI launch prepares missing browsers before host startup; the [browser dependency contract](../development/browser-dependencies.md) owns platform and privilege requirements. Browser binaries are downloaded on the host and excluded from the archive.

Do not include `.env`, `.data`, hidden state, test fixtures, or miscellaneous local native build outputs in releases. Private Mewlink central service sources are also excluded.

## Windows Installation Wizard

The [installer contract](../development/windows-installer.md) owns its managed WSL environment and user-data boundary; [ADR 0143](../decisions/0143-windows-installation-wizard.md) owns the delivery choice. The installer is separate from the native Windows runtime and from the retired Mewnager application.

Build `mew-windows-setup-x64.exe` on a Windows worker with Node 24 and the checksum-pinned Inno Setup compiler. First publish the same-version `v<version>` runtime release. The installer source must be the exact commit referenced by that runtime tag. The builder retrieves its Linux x64 checksum, pins it inside `install-manifest.json`, bundles the locked CLI production dependencies, and refuses a missing or ambiguous runtime identity. The private Node and Ubuntu rootfs inputs follow `apps/windows-installer/downloads.json`; review their official origins and hashes when changing versions. Packaging never runs the installer or modifies a host distribution.

```powershell
node apps/windows-installer/build.mjs --output artifacts
```

`.github/workflows/windows-installer-release.yml` uses the matching `mew-windows-v<version>` tag, publishes with `--latest=false` (so it never displaces the unified `v<version>` release at `/releases/latest`), and runs in the protected `windows-installer-release` environment. Unsigned CI build artifacts are verification inputs, not approved public installers. Configure `WINDOWS_INSTALLER_SIGNING_PFX` (base64 PFX) and `WINDOWS_INSTALLER_SIGNING_PASSWORD` as protected environment secrets, require reviewers, and verify the publisher certificate before public use. The release path must reject missing signing configuration or an invalid Authenticode signature. Recompute the EXE checksum after signing and publish that signed file plus its `.sha256`; never replace an existing version's assets. Do not store PFX material or certificate passwords in the repository or logs.

Before publication, run this acceptance matrix on clean Windows x64 machines without Node, Rust, or compiler tools:

- WSL absent, already installed, WSL 1-only, and WSL 2 ready; existing unrelated distributions and user files must remain intact.
- UAC acceptance and cancellation, disabled virtualization or restrictive Windows policy, restart deferred, logon resume, and manual rerun of the same installer.
- Fresh administrator creation, browser closed before creation, expired setup link, repeated shortcut while Mew is already running, and reopen errors. URLs and setup tokens must not appear in installer logs or files.
- Valid and corrupt cached downloads, offline interruption, incomplete import, failed ownership validation, and missing essential executable files followed by same-version repair.
- Upgrade/reinstall with existing accounts and projects, controller exit/abnormal termination, Windows localhost forwarding, and concurrent shortcut/setup attempts. Verify application editing, terminal and login-browser behavior, rather than only file markers.
- Valid Authenticode publisher/timestamp, matching post-sign checksum, Windows security prompts, and uninstall retaining the environment and data.

Initial signed installer build, publication, UAC/reboot acceptance, and clean-host application checks have not been performed. Do not advertise a working download until these gates pass. The [guided-installation work record](../work/guided-installation-and-first-owner.md) records the isolated checks actually run.

## Bundling Licenses

New distributions of Mew itself follow the [Mew Source Available License 1.0](../../../LICENSE). Personal use, internal company use, and selling outputs are permitted, but selling Mew or modified versions and providing paid hosting or SaaS are prohibited without separate written permission. Detailed scope and existing MIT grants follow [Decision 0053](../decisions/0053-source-available-license.md); rights for external contributions follow the [Contribution Acceptance Criteria](../../../docs/development/contributing.md).

Before publishing, verify that the full texts of the root `LICENSE` and `apps/cli/LICENSE` are identical. These packages' package.json files and their own package entries in each lockfile use `SEE LICENSE IN LICENSE`. Executable packaging copies the root LICENSE. Individual license, notice, and corresponding source obligations for third-party components remain in effect and are not replaced by this restrictive license.

## Automated Releases

Dispatch `.github/workflows/cli-release.yml` on `main` with `publish` enabled. The run publishes the files it built and checked, so no tag is needed beforehand ([ADR 0317](../decisions/0317-publish-the-verified-build.md)). Without `publish`, the run only checks. Pushing a `v<version>` tag by hand remains a fallback that rebuilds everything.

```bash
gh workflow run cli-release.yml --ref main -f publish=true
```

The run proceeds in the following order.

1. Read the version from `apps/cli/package.json` and emit `tag`, `version`, `minor`, `prerelease`, and `publish` outputs. A publishing run must be on `main`, and stops here if the version's tag points to another commit. A pushed tag must match the version.
2. Build four Node.js 24 runtimes on Ubuntu 22.04 and macOS 15, each on x64 and ARM64. The release also calls the Windows workflow for the x64 runtime. Jobs install locked dependencies, run their checks, and package archives and checksums. A separate job tests and packages the standalone CLI, all three installers (`install.sh`, `install.ps1`, `install-termux.sh`), and the clean `mew-source.tar.gz` Termux source archive.
3. After all runtime and installer jobs succeed, a publishing run waits for approval in the protected `cli-release` environment. It then creates the `v<version>` tag at the run's commit, if missing, and the release with `--latest`. The release contains five runtime archives (including `mew-runtime-win32-x64.tar.gz`), `mew-cli-standalone.tar.gz`, `install.sh`, `install.ps1`, `mew-source.tar.gz`, `install-termux.sh`, and the `SHA256SUMS` manifest covering all ten files. Repeated runs verify existing files against the manifest.
4. The `container-smoke` job runs in parallel with Windows and macOS packaging as soon as `runtime` finishes: it downloads and checksum-verifies `mew-runtime-linux-x64.tar.gz`, builds `Dockerfile --target release` for `linux/amd64`, and smoke-tests non-root execution (`uid 1000`, `MEW_INSTALL_CHANNEL=container`, bundled `tmux`, live HTTP startup, and first-owner `#setup=` output). The `container` job waits for `container-smoke` (and `release` in a publishing run), verifies both Linux runtime archives, builds the multi-arch (`linux/amd64,linux/arm64`) OCI image, and in a publishing run pushes it to `ghcr.io/<owner>/mew:<version>` (plus `:<major>.<minor>` and `:latest` for stable releases).

Runs on the same branch queue behind each other, including one that awaits approval. Cancel a failed or abandoned run before dispatching its replacement. Do not push workflow changes to `main` while a release awaits approval: `GITHUB_TOKEN` cannot create a tag at a commit whose workflow files differ from `main`. If that happens, dispatch a new run from the current `main`.

Two checks run outside the release and never hold it up. Pushes to `main` that change `apps/ios` run the iOS simulator tests, and pushes that change Windows or packaging sources check ARM64. Those tests do not cover the web side of the iOS bridge (`src/runtime/native-*`), so check such changes in the app before a release.

Manually dispatch `.github/workflows/windows-native-check.yml` to verify both x64 and experimental ARM64. Both runners build with MSVC, package the runtime, run `release-windows-verify.ts`, and upload successful builds as Actions artifacts. The x64 job also tests installer staging in Windows PowerShell and exercises the CLI from a verified archive cache, checking local owner setup, UI responses, and shutdown. It uses browser executable overrides. ARM64 checks the packaged host and remains a maintainer artifact. [Windows native contract](../development/windows-native.md) · [ADR 0219](../decisions/0219-windows-native-cli-preview.md).

Assign reviewers for `cli-release`, `desktop-release`, and the separate `windows-installer-release` environment in the repository settings. `cli-release` must allow the `main` branch and `v*` tags. The workflow uses the current repository through `${{ github.repository }}`. After a transfer, follow the [Repository Transfer Checks](repository-maintenance.md#transferring-github-ownership) to verify reviewers, allowed tags, protection rules, and settings previously supplied by the organization for every release environment. The [agent execution rules](../development/getting-started.md) require a build after implementation changes and prohibit deployment and server lifecycle operations; agents do not push tags, run workflows, or deploy on the user's behalf.

## Initial Publication and Subsequent Versions

Archive link checks resolve the runtime root and final symlink targets against the same physical directory on macOS. CLI tests check Unix permissions on POSIX hosts, including WSL, where the Windows installer runs managed Postgres.

Historical preview releases include [mew-cli-v0.1.5](https://github.com/s-saens/mew/releases/tag/mew-cli-v0.1.5) and `mew-termux-v*`. Subsequent unified releases use `v<version>` tags.

For the next version, update `apps/cli/package.json` and `apps/cli/package-lock.json` together, push `main`, then [dispatch a publishing run](#automated-releases). Because `install.sh`, `install.ps1`, and `install-termux.sh` resolve the latest release dynamically, no installer version pin needs to be edited per release. Running installations update directly from **Menu → Updates → Update** (with launcher-supervised hot-swap and automatic rollback on Linux, macOS, WSL, and native Windows, or sibling-build swap with rollback on Termux). Container deployments update by pulling the new GHCR image (`docker compose pull && docker compose up -d`). For manual CLI updates or version pinning, users stop the background instance and rerun `/releases/latest/download/install.sh`, `install.ps1`, or `install-termux.sh` (with `MEW_INSTALL_VERSION` / `-Version` when pinning). Account and Postgres schema compatibility must be checked separately before downgrading; incompatible cluster majors are never reset automatically.

## Publishing Gates

- Pass native module imports, `tmux -V`, and runtime import and link checks on the four POSIX releases. Pass the Windows x64 job for Job Objects, the CMD shim, psmux attach, output save/cancel, and compiled host startup.
- On a clean Windows x64 host with Node.js 24 and npm, run the native preview without WSL. Verify browser setup, editing a Windows project, terminal access, Ctrl+C shutdown, relaunch with the same data, and optional external PostgreSQL.
- On a clean Windows x64 host without Node.js, npm, or WSL, run the PowerShell installer. Verify download, first launch, relaunch from the installed command, and preservation of data after rerunning the installer.
- Verify the required browser-installer manifest entry and file, preparation before host startup, cancellation, missing/invalid overrides, and a clean-host preparation on each supported platform. Browser download time must not consume the host readiness timeout.
- Verify that distribution files contain no personal data, secrets, or private central service sources and include native component redistribution notices and corresponding sources.
- In an empty working directory on each supported OS, perform hands-on checks of browser first-owner creation, one-time setup closure, explicit temporary-password automation, editing, terminal use, relaunching, and preservation of account/device registrations. Fixture verification for the current implementation work does not replace these hands-on checks.
- Verify the multi-arch container image (`Dockerfile --target release`) starts non-root (`uid 1000`), omits `@embedded-postgres`, prints a first-owner `#setup=` link on fresh `/data`, persists `/data` across container recreation, works standalone without Postgres, and connects cleanly to Postgres in `compose.yaml`.
- Check initial Mewlink registration, the online QR code, and local login, editing, and terminal use from an external browser. Other NATs and mobile networks follow the [existing remote verification scope](../development/remote-access.md#verification-and-remaining-gates).

The work record distinguishes actual local checks from publication and platform acceptance. Actual release publication, GHCR image publication, and clean-host checks remain separate gates.

Before advertising curl installation, also verify a host without Node/npm/Git,
an existing WSL 2 distribution with and without user systemd, Windows interop
failure, login task ownership and reboot recovery, quoted installation paths,
private Node after login, interrupted/repeated downloads, and preservation of
unrelated files and distributions. See the [unified rollout work record](../work/unified-release-and-self-update.md) and [installation work record](../work/unattended-npm-installation.md#015-release-preparation) for verified checks.
