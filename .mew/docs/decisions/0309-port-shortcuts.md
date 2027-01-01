---
title: "0309 — Open a running localhost app by port"
description: "Adds the authenticated /p:PORT address to the project app preview and separates device shortcuts from public page navigation."
created: "2027-01-01"
status: partially-superseded
partiallySupersededBy:
  - 0310-shortcut-apps-on-mew-origin.md
---

## Context

An owner who knows a development server's port should be able to bookmark it even if the server started outside Mew.

## Decision

Extend [ADR 0230](0230-project-app-tabs.md) with a typed address that fixes the scheme and host to HTTP on localhost. Both direct and Mewlink entry use the [existing app preview](../development/app-preview.md) with the owner's login, terminal access, protected port checks and session lifetime. The shortcut grants no access by itself. Public page names cannot contain a colon.

## Alternatives and consequences

Requiring a command link would exclude apps started elsewhere. Serving app scripts directly on the workspace origin would give them access to the workspace. Reusing the isolated preview keeps its browser compatibility limits. [ADR 0310](0310-shortcut-apps-on-mew-origin.md) replaces this isolation for direct connections. The shortcut needs no listener discovery or extra exposed port. Mewlink depends on the central launcher forwarding the device path or target.
