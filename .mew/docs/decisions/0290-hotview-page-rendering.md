---
title: "Group offscreen Hotview blocks and prepare the next page"
description: "Records why Hotview uses range spacers, a Markdown Worker and a bounded HTML cache with larger pages, including the ProseMirror compatibility risk."
created: 2026-12-23
status: accepted
---

# Group offscreen Hotview blocks and prepare the next page

## Context

[ADR 0278](0278-paged-hotview.md) bounded the editable model. Short pages still required frequent navigation. Enlarging them left a DOM element per top-level block and repeated Markdown work on every visit.

## Decision

Keep the [Hotview page boundary rules](../development/hotview-rendering.md) and raise the target to 100,000 UTF-16 code units. Represent hidden runs with equal-span view descriptors. Retain the actual document for edits, history and Yrs. Prepare the following page in a Worker and share exact-source HTML results. Keep schema conversion on the main thread.

## Alternatives and rationale

Waiting for a cold Worker on every mount delayed input. At an 80,000-unit target, five local Chromium runs on a 302,544-line fixture gave median times of 870 ms to the first edit with that wait and 679 ms with next-page preparation. Removing paging would still require loading the complete model. Per-block placeholders only reduced descendant counts.

## Consequences

The 10,000,346-byte fixture went from 490 pages to 99. At the new target, initial top-level DOM elements fell from 983 to 24. Median time from mounting the pane with the source already available to observing the first automated edit was 725 ms, up from 583 ms at the original page size. These measurements include collaboration setup and browser automation. File transfer and application startup are excluded.

ProseMirror has no public range view API. The adapter wraps an internal descriptor method once and checks for a registered view before projecting children. Review the adapter and rerun scroll, selection and input tests on upgrades. The cache retains recent source strings and HTML in memory. DOM normalization and very large individual blocks can still delay interaction.
