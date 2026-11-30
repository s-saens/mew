---
title: "0229 — Large project uploads on the owner's device"
description: "Replaces the per-file project upload cap with owner confirmation above 1 GB. Records the use of bounded requests on direct, Mewlink, and native connections."
status: accepted
created: "2026-11-30"
updated: "2026-11-30"
---

## Context

The 25 MiB limit on project uploads protected temporary disk space but also prevented the [workspace owner](0228-single-owner-workspace.md) from attaching videos to documents or messages on their own host. An upload could use the full connection time before the owner learned that the server had rejected the file.

## Decision

Let the owner upload project files without a fixed per-file cap. The editor, agent composer, and file explorer ask before sending any single file over 1 GB (1,000,000,000 bytes). The owner can cancel before any bytes are sent. Existing authentication, path permissions, and upload rate limits apply.

Workspace clients send files over 8 MiB in sequential parts of up to 8 MiB on direct, Mewlink, and native connections. The server assembles the parts on temporary disk before publishing the file to its destination. The original multipart endpoints still accept complete files from API clients. [Remote request budgets](../development/remote-access.md#protocol-and-resource-lifetimes).

## Alternatives and consequences

A higher fixed cap would reject the owner's next file above that cap. Raising limits for all native and remote requests would also increase memory use for routes that buffer request bodies. Splitting project uploads adds temporary state and request overhead but keeps each request within the transport's budget. A confirmed file still needs space on the host and enough time to transfer.

The 1 GB threshold applies to files selected for upload. Voice recording has its own [capture limit](../../../docs/guides/editor.md#record-voice). File placement and Git behavior follow the [temporary attachment decision](0159-temporary-attachment-git-boundary.md).
