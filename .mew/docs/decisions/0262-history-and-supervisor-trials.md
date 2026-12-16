---
title: "0262. Keep History parsing optional and isolate the supervisor trial"
description: "Limits the Linux Rust History helper to bounded JSONL projection and the Rust supervisor to a stub replay harness. Records why Node keeps session ownership and SQLite access."
status: accepted
created: "2026-12-17"
updated: "2026-12-17"
---

## Context

The [migration plan](../work/rust-backend-migration.md) identified per-tab memory and parsing changed History sources as separate costs. The [History contract](../development/agent-sessions.md#history-search) includes account boundaries, project verification and provider-specific exclusions.

## Decision

Apply [ADR 0259](0259-incremental-rust-backend.md) to a Linux-only parser trial. Keep file selection, session metadata validation, text cleanup, database writes and result merging in Node. The helper receives only bounded batches over private pipes. Node can retry a failed projection from the original lines before publishing any rows.

Keep the Rust supervisor in an isolated replay harness. A locked fixture journal has one owner and contains a session ID and display events. Each pending permission has a unique in-memory handle that expires on resolution or owner exit. No production session can select this owner.

## Alternatives and consequences

Replacing the whole Worker might avoid its module footprint but transfers storage and access policy. Keeping the parser resident would amortize startup and retain another process. The [measurements](../work/rust-backend-migration.md#3-reduce-history-indexing-costs) support keeping Node as the default. The supervisor trial exercises recovery without live tool effects. It cannot establish production memory savings or ACP compatibility. Reconsider ownership only after authenticated IPC, durable recovery and representative lifecycle benchmarks pass a separate review.
