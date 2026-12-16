---
title: "0253 — Responsive project panel presentation"
description: "Changes multi-project panels from always compact to width-based compact or desktop docking while retaining scoped project ownership and layout."
status: accepted
created: "2026-12-16"
---

## Context

[ADR 0152](0152-multi-project-workspace-sessions.md) chose compact presentation for every project panel. Wide panels have room for several tools but could only show one at a time.

## Decision

Use the existing desktop docking presentation when a project panel is at least 768 CSS pixels wide, and compact presentation below that width. Measure each panel independently. Keep the project workspace mounted and retain its scoped requests and project-panel layout storage through resizing. This changes the always-compact presentation choice in ADR 0152; its session and ownership boundaries remain in force.

## Alternatives and consequences

Keeping all panels compact avoids layout transitions but wastes space in wide panels. Using the browser viewport would apply one presentation to differently sized panels. Per-panel measurement supports both arrangements but requires the dock and compact views to preserve live state as width changes. The [workspace layout contract](../development/ui-workspace-layout.md#multi-project-board-and-compact-presentation) owns the implementation details.
