---
title: "0310 — Optional dedicated origins for direct app previews"
description: "Adds MEW_PREVIEW_ORIGIN so operators with wildcard DNS can run each localhost app on its own browser origin, and keeps the isolated frame as the default."
created: "2027-01-01"
status: accepted
extends:
  - 0230-project-app-tabs.md
  - 0309-port-shortcuts.md
---

## Context

Direct previews run in a sandboxed frame with an opaque origin. An editor opened through `/p:4321` failed because it edits pages in its own child frames, and the browser treats each of those frames as a different origin. Source rewriting can imitate storage and navigation. It cannot grant access between opaque origins.

## Decision

Let the operator set an origin template that contains the app's port. Mew authorizes the launch on its own origin and hands the tab to the app origin with a single-use ticket. It then relays the app without a frame or source rewriting. The isolated frame remains the default for hosts without wildcard DNS. The [preview contract](../development/app-preview.md#dedicated-app-origins) describes sessions, headers and limits.

## Alternatives and consequences

Allowing the app to run on the workspace origin would fix its frames without DNS. Any script in the app could then use the terminal. Extending the compatibility layer would cover individual browser features and leave child frames broken. Detecting a usable hostname automatically could send a ticket to someone else's server on a shared domain, so the operator names the origin.

The operator must provide DNS, a certificate and proxy routing once for all ports. The app's address replaces the Mew address in the tab. Apps on a sibling host are same-site with Mew, which relies on host-only cookies and exact origin checks. Operators who run untrusted apps need a separate domain.
