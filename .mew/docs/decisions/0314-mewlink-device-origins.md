---
title: "0314 — Give each Mewlink registration its own browser origin"
description: "Separates installed device code and browser storage by registration while preserving public device links and the demo."
created: "2027-01-02"
status: accepted
---

## Context

Device hosts supply executable UI code. A shared execution origin let that code read cached documents and agent messages belonging to other devices. Key prefixes organize data but cannot restrict script access. The popup policy protects window relationships and leaves storage shared.

## Decision

Amend the execution origin in [ADR 0203](../history/decisions/0203-mewlink-workers-p2p-ui.md). The public service derives a DNS label from the first 48 lowercase hexadecimal digits of SHA-256 over the case-sensitive registration ID. The [launcher](../development/remote-access.md) uses the resulting HTTPS origin under `app.mew.run` for HTML, signaling and the resource worker. Central authentication stays on `link.mew.run`. The demo keeps the bare app host.

## Alternatives and consequences

Names can change or be reused. A random origin per visit would discard useful state on every reconnect. Registration-based origins survive renames and give a replacement registration fresh storage. Multiple accounts on one registration still share an origin.

Provision wildcard DNS and TLS before rollout. Keep the popup policy. Do not copy or delete old shared storage automatically. Save pending drafts and close old tabs before switching. Device-local browser preferences may need to be set again. The [iOS bridge](../development/ios-client.md) also checks the new host format.
