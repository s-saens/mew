---
title: "Prepare virtual browser dependencies during Mew installation"
description: "Extends ADR 0139 so shared Linux/WSL preflight prepares the virtual desktop used for agent sign-in and Browser. Keeps system packages host-managed and validates capture, input, and WebRTC dependencies before launch. Links the superseding project-app tab decision."
created: "2026-11-26"
updated: "2026-12-01"
status: accepted
extends:
  - 0139-browser-runtime-dependencies.md
---

> **2026-12-01 update.** [ADR 0230](0230-project-app-tabs.md) records the current project-app tab and provider sign-in decisions. The following record describes the earlier decision.

# Prepare virtual browser dependencies during Mew installation


Chrome and Chromium can both pass preflight on a new Linux or WSL host while the virtual login screen still fails. The Windows wizard prepares the required display packages through apt. Source and general prebuilt installs share a browser preflight that previously stopped at executable and shared-library checks.

Use the common preflight to check the native Browser and sign-in dependencies on Linux/WSL. Install the missing desktop stack with apt where available and repeat the checks. Verify that the WebRTC addon packaged with Mew loads. Keep the source startup check read-only.

Installing dependencies when sign-in opens would move system package changes and privilege prompts into an interactive session. Bundling the display stack into release archives would add platform-specific binaries that already have a host update channel. The [browser dependency contract](../development/browser-dependencies.md) defines the prerequisites and recovery for other Linux distributions. Preflight requires package-manager access and root or sudo when apt repair is needed. Runtime display startup and provider login remain separate verification steps.

## Decision notes

Extends the installation boundary in [ADR 0139](0139-browser-runtime-dependencies.md).
