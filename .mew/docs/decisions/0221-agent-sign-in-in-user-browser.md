---
title: "0221 — Open agent authorization in the user's browser"
description: "Chooses provider-supported user-browser approval for Codex, Claude, Kimi Code, and Cursor. Retains host callbacks and interactive terminals where required, and defines the shared job and authentication boundaries. Links the superseding project-app tab decision."
created: "2026-11-26"
updated: "2026-12-01"
status: accepted
---

> **2026-12-01 update.** [ADR 0230](0230-project-app-tabs.md) records the current project-app tab and provider sign-in decisions. The following record describes the earlier decision.

## Context

Agent sign-in in a host browser waits for Chrome, a virtual display, FFmpeg, and WebRTC. Users often have a provider session in the browser where they already run Mew. Device authorization and provider-issued manual codes can complete login on another device. Callback-based flows can still need the browser and CLI to share the host loopback interface.

## Decision

Make the provider's user-browser method primary when the runtime supports it. The registry identifies the browser target, approved link hosts, and available code input. Mew starts the registered CLI login, displays its transient instructions, and reconnects the agent after completion. The registration also specifies whether a method can open host Chrome.

- Codex uses device authorization, with a separate host-browser choice for the loopback flow.
- Kimi Code uses device authorization for both regions. Cursor uses its printed approval link.
- Claude Code uses the CLI's authorization-code prompt and offers the host browser on the same job.
- Antigravity ACP 1.1.1 advertises Google OAuth with a host callback, plus other provider authentication choices. Continue using the advertised choices and the host viewer for its Google OAuth. Newer CLI terminal-authentication support does not establish capability in the pinned release.
- Hermes, OpenCode, OpenClaw, and Prime Agent retain provider selection in their interactive login paths. The tmux shell has no separate provider login.

This decision narrows [ADR 0150](0150-shared-browser-login.md) to agent methods that use the host viewer. The internal Browser and other host-viewer consumers still share that component and capability check.

## Alternatives and consequences

A universal external link would strand host loopback callbacks on a remote user's device. A general callback tunnel would introduce a new network and authority boundary for provider-specific OAuth. Provider-supported device or manual-code login avoids that dependency. A login job exposes only its own transient instructions, and credentials stay with the provider CLI.

Users can sign in to supported agents without a working host display during the login attempt. Codex device login requires provider-side enablement. The installation readiness checks still cover the native Browser under [ADR 0218](0218-managed-browser-desktop-dependencies.md). See the [login job contract](../development/login-desktop.md) and the [runtime guide](../../../docs/configuration/agent-runtimes.md).
