---
title: "0230 — Open project apps in the user's browser"
description: "Records the choice to serve command-reported apps through an authenticated single-port or Mewlink connection, retire host Chrome and its login screens, and use provider-supported user-browser sign-in."
status: accepted
extendedBy:
  - 0310-dedicated-app-origins.md
created: "2026-12-01"
updated: "2027-01-01"
---

## Context

People opening a running project's web address already have a Mew connection. A tunnel may expose only Mew's listening port. Streaming a second browser on the host adds display, encoding, network, and input latency. Asking each visitor to forward another port makes ordinary project feedback depend on their network setup.

## Decision

Open project app links in new tabs on the viewing device. On direct connections the host serves an authenticated, isolated app preview through Mew's existing HTTP and WebSocket listener. On Mewlink an isolated preview origin uses the authenticated device connection. Keep the existing command-output discovery limits and require a specific loopback target. Retire the general host browser, remote login viewers, and terminal-initiated browser jobs. Provider-supported device codes, manual callbacks, and user-browser sign-in continue to use their existing job ownership rules. [App preview contract](../development/app-preview.md) and [provider sign-in](../development/login-desktop.md).

This supersedes the host-browser choices in [0146](0146-native-browser-video-and-local-app-tabs.md), [0150](0150-shared-browser-login.md), [0173](0173-command-web-links.md), [0184](0184-terminal-browser-requests.md), [0218](0218-managed-browser-desktop-dependencies.md), and [0221](0221-agent-sign-in-in-user-browser.md). It revises the proxy portion of [0160](0160-remove-mew-port.md). Discovery of arbitrary listeners and process shutdown remain retired.

## Alternatives and consequences

DOM mirroring and video streaming both require a second browser to render the project. A separate per-app port or wildcard hostname on the direct host would require additional tunnel or DNS configuration. [ADR 0310](0310-dedicated-app-origins.md) later offers the wildcard hostname as an option. The chosen transports let a user open an app with one click. The direct path has a URL compatibility layer, Mewlink needs centrally provisioned preview origins, and a hard-coded OAuth loopback redirect still follows the browser that receives it. A provider or CLI that requires an actual host browser needs its own supported sign-in method.
