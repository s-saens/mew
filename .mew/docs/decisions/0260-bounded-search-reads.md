---
title: "0260. Trial bounded reads for content search and indexing"
description: "Keeps search in Node after profiling showed file reads dominated fallback scans. Defines independent opt-in trials for ordered SSE reads and parallel index preparation with one SQLite writer."
status: accepted
created: "2026-12-17"
updated: "2026-12-17"
extends:
  - "0058-search-query-and-catalog-batches.md"
related:
  - "0259-incremental-rust-backend.md"
---

## Context

In [phase 0](../work/rust-backend-migration.md#0-establish-workload-frequency), reads accounted for 80% of measured scan stages. Most work would remain in Node under the proposed [Rust boundary](0259-incremental-rust-backend.md). A helper would add data transfer and startup costs for the smaller matching stage. The current index also waits for each file in a batch before preparing the next.

## Decision

Keep source verification, RE2 matching and previews in Node. Trial two independent switches, off by default. One overlaps up to four reads for progressive fallback scans and releases matches in catalog order. The other prepares index entries in groups of four with a shared metadata statement per write batch. Both keep path checks in Node. Retain the [existing candidate rules](0058-search-query-and-catalog-batches.md), the 128-entry SQLite transaction boundary and scanner fallback throughout construction.

Keep edits and deletions ordered behind a rebuild. A completed job may clear only its own dirty markers. A newer edit must remain searchable from source until its own commit, including when a previous job finishes after that edit arrives.

## Alternatives and impact

Unbounded prefetch would amplify memory and file descriptor use. Serving a partly built index would require proving coverage for unprocessed paths and preserving truncation. Faster preparation reduces the time spent in fallback without changing those rules. The [phase 1 results](../work/rust-backend-migration.md#1-accelerate-fallback-search) show improved completion times but slower early results. Retain serial defaults until the rollout gates hold. The [search contract](../features/projects-files-search/filename-content-search-and-replacement.md#bounded-read-trials) owns trial behavior.
