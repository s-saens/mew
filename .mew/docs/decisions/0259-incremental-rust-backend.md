---
title: "0259: Evaluate Rust at backend process boundaries"
description: "Proposes optional Rust helpers for measured backend bottlenecks, with Node retaining policy, persistence and fallback. Compares a full rewrite, native addons and Node optimizations."
status: proposed
created: "2026-12-17"
updated: "2026-12-17"
---

## Context

[Process memory](../development/process-memory.md) scales with live agent processes. File search has a different cost profile. A selective indexed query can finish in milliseconds while a full scan takes over a second in the [local benchmark](../work/rust-backend-migration.md#local-baseline). A server rewrite would leave most per-session processes intact.

## Proposed decision

Evaluate one optional Rust executable at a time, starting with read-only search. Follow the selection and fallback precedent in [ADR 0248](0248-native-mcp-line-relay.md). Keep Node responsible for accounts, project visibility, path resolution, SQLite writes, public APIs and session ownership. Require a separate decision before transferring any of those responsibilities. This proposal changes no runtime defaults.

Use private child stdio with a version handshake, request IDs, bounded batches, backpressure and cancellation. Pass only authorized inputs. Reject unexpected IDs, paths and oversized replies. Stop the child on parent exit or timeout. Keep sensitive content out of logs and command arguments.

## Alternatives and rationale

- Optimize Node batching and index coverage first. Keep that implementation if it meets the same targets. It also provides a fair comparison for Rust.
- An in-process addon avoids copying large inputs but shares the server's failure boundary. Reconsider it only if measured transfer costs dominate.
- A full Rust service could remove the main Node runtime. It would also move authentication, streaming, storage and reconnect behavior together, making regressions harder to isolate.

## Consequences

Each helper adds packaging, compatibility tests and another failure mode. A helper alongside an unchanged worker can increase memory. Use the [rollout gates](../work/rust-backend-migration.md#release-gates) before enabling any path. Retain the existing implementation on unsupported platforms and when native artifacts are absent or incompatible.
