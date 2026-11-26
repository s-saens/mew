---
title: "Browser runtime dependencies"
description: "Defines source and prebuilt preparation for Google Chrome, pinned Playwright Chromium, and the Linux/WSL virtual desktop used by Browser and sign-in. Covers apt repair, FFmpeg and X11 capability checks, WebRTC addon loading, overrides, and platform limits."
created: "2026-11-05"
updated: "2026-11-26"
---

Mew prepares ordinary Google Chrome for the native Browser and login screens, and Playwright Chromium for UI automation and the retained DOM compatibility endpoint. Localhost proxy tabs do not require a host browser. [ADR 0146](../decisions/0146-native-browser-video-and-local-app-tabs.md) updates ADR 0137's UI routing without changing the two executable preparation roles. `server/browser-dependencies.ts` owns installation and readiness checks. Missing browsers are an installation problem rather than a prerequisite users must discover by opening a panel.

## Commands and installation boundaries

Run these from a source checkout after installing npm dependencies:

```bash
npm run browsers:install
npm run browsers:check
```

`browsers:install` installs missing browsers, Linux browser libraries, and the native Browser and sign-in system packages on apt-based Linux hosts, then checks readiness. `browsers:check` inspects the same executables, capabilities, and libraries without installing them. Errors identify the missing dependency and repair action. Invalid executable overrides fail rather than silently selecting another browser.

The command reads the same host `config.env` and application `.env` as the server, without creating server data or changing Windows directory permissions. Browser overrides and `PLAYWRIGHT_BROWSERS_PATH` therefore apply to both preparation and runtime. Pinned browser paths are queried in a subprocess using the resolved environment.

| Entry point | Dependency behavior |
| --- | --- |
| Source `./mew setup` and `./mew update` | Run installation after `npm ci`, before the application build and server launch |
| Source `./mew start` and `./mew restart` | Run a read-only readiness check; restart checks before stopping the existing server. On failure, direct the operator to `npm run browsers:install` |
| Prebuilt CLI launch | Run the runtime's dependency preparation before forking the server host or starting its 60-second readiness timeout. Unattended service startup uses the read-only check |

These are user-facing execution paths. Agents still follow the repository's [execution restrictions](getting-started.md#execution-and-verification); dependency verification does not authorize running the launcher, starting a server, or publishing a release.

## Executables and updates

The installer invokes the locally installed, version-pinned Playwright CLI. It never downloads a newer CLI through `npx ...@latest`.

- For the automation role, install the Chromium revision and headless shell selected by the runtime's `playwright-core` dependency. An existing system Chromium does not satisfy the default pinned-revision requirement. `MEW_CHROMIUM_EXECUTABLE` can select a compatible explicit executable instead.
- For external browsing and login, reuse installed ordinary Google Chrome. If absent on a supported platform, invoke the pinned CLI's `install chrome`. Preserve an existing Chrome installation. Google Chrome follows its OS/vendor update mechanism rather than Playwright's pinned Chromium revision.
- Validate and honor `MEW_CHROME_EXECUTABLE` and `MEW_CHROMIUM_EXECUTABLE`. The compatibility variable `MEW_BROWSER_EXECUTABLE` remains below each purpose-specific override. Operators must supply a browser compatible with the requested role; automatic preparation does not replace a configured executable.

Browser downloads live on the host in the vendor or Playwright browser installation locations. They are not committed to Git or embedded in the npm package or runtime archive. The runtime ships the installer and pinned Playwright tooling needed to prepare them.

## Host requirements and platform limits

On Linux/WSL, inspect executable shared-library dependencies with `ldd`. Run the pinned CLI's `install-deps chromium` only when required browser libraries are missing. Installing system packages and ordinary Chrome may require root or sudo, network access, and the host package manager. Run preparation interactively with an account allowed to install these dependencies before using an unattended service. A failed preparation blocks readiness and reports the repair command.

Automatic ordinary Chrome installation on Linux/WSL is limited to x64. Linux arm64 requires an explicit compatible executable through `MEW_CHROME_EXECUTABLE`; otherwise preparation fails with an actionable message. Windows Chrome does not satisfy a WSL installation. On macOS and native Windows, browser shared-library dependencies are handled by the OS; this implementation does not establish successful installation or launch on those platforms.

On Linux/WSL, the common preflight checks Xvfb, FFmpeg with `x11grab` and `libx264`, and Python 3's ability to load the X11 and XTest libraries. If a check fails on an apt-based host, installation uses apt to prepare `xvfb`, `ffmpeg`, `python3`, `libx11-6`, and `libxtst6`, then repeats the checks. On other Linux distributions, install equivalent packages using the system package manager. The preflight also loads Mew's packaged `node-datachannel` addon. Reinstall Mew dependencies if the addon fails to load.

The [native login screen](login-desktop.md) uses this Linux/WSL desktop stack. Successful preflight verifies dependency availability. Launching an isolated display and authenticating with a provider are separate runtime checks. [ADR 0218](../decisions/0218-managed-browser-desktop-dependencies.md) extends the preparation boundary in ADR 0139.

Current consumers: [native Browser](browser-desktop.md), [retained DOM browser](../history/dom-browser-purpose-routing.md), [UI tests](browser-testing.md), [login screen](login-desktop.md), and [prebuilt CLI](cli-distribution.md). Rationale follows [ADR 0139](../decisions/0139-browser-runtime-dependencies.md); actual checks and limits belong in the [work record](../work/browser-runtime-dependencies.md).
