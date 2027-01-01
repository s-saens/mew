---
title: "0310 — Run /p:PORT apps directly on the Mew origin"
description: "Replaces the isolated frame for direct /p:PORT shortcuts with a top-level page on the Mew origin, accepting that a trusted local app can operate Mew."
created: "2027-01-01"
status: accepted
partiallySupersedes:
  - 0309-port-shortcuts.md
---

## Context

A document editor opened through `/p:4321` failed because it edits pages in its own child frames. The preview sandbox gives every frame a separate opaque origin. The owner wants the app to work as it does on `localhost`, at the same Mew address and without an added frame.

## Decision

On direct connections, serve the app as the top-level page under `/p:PORT/` on the Mew origin. Keep the login, terminal access and protected port checks on every request. Ask for confirmation when another site leads to the app. Command links keep the isolated frame, and Mewlink keeps its separate preview origin. The [preview contract](../development/app-preview.md#shortcut-pages) describes the details.

## Alternatives and consequences

Browsers isolate pages by origin, and a path does not change the origin. An app at `/p:PORT` can therefore call Mew with the owner's authority, including the terminal. This is acceptable for an address that the owner types for an app they run on the same host. A flaw or a third-party script in that app gains the same reach. The confirmation page blocks links from other sites that try to exploit such a flaw. It does not contain a malicious app.

A separate hostname per port would keep apps isolated and need no source rewriting. It was implemented and reverted because it changed the address and required wildcard DNS. Adding more compatibility code to the sandbox cannot restore access between opaque origins.
