---
title: "0284 — Synchronize desktop layout and layout presets per account on the server"
description: "Persists signed-in accounts' desktop layout geometry and desktop layout presets in DATA_DIR/user-ui-state.json via authenticated /api/user-ui endpoints with presence broadcasts, one-time local migration, and localStorage caching. Partially supersedes ADR 0134's device-only desktop storage boundary while keeping mobile and project-panel layouts local."
created: "2026-12-21"
updated: "2026-12-21"
status: accepted
partiallySupersedes:
  - 0134-account-desktop-layout.md
preserves:
  - 0133-realtime-account-tabs.md
---

## Context

Under [ADR 0134](0134-account-desktop-layout.md), desktop panel geometry (`mew:device-layout:<account>:desktop`) and desktop layout presets (`mew:layout-presets:<account>`) remained exclusively in browser `localStorage`. As a result, switching browsers or devices lost customized presets (such as `Default` and `Preset 1`) and desktop arrangements, and neither server tools nor agents could inspect the user's configured desktop presets from `DATA_DIR/user-ui-state.json`. The user explicitly requested server synchronization for these settings.

## Decision

Store signed-in accounts' desktop layout presets and desktop layout geometry in `DATA_DIR/user-ui-state.json` under `layoutPresets` and `desktopLayout`:

- `GET` / `PUT /api/user-ui/layout-presets` (`requireAuthenticated`) stores validated `LayoutPreset[]` (max 50 presets, 128 KiB serialized, deduplicated by `layoutFingerprint`, preserving an intentionally empty `[]`). Broadcasts `{ type: 'layout-presets' }` over the account presence socket.
- `GET` / `PUT /api/user-ui/desktop-layout` (`requireAuthenticated`) stores validated `{ dock, chrome }` geometry (max 64 KiB serialized, with project-specific `dock.tabs` and `dock.active` stripped so project tab assignments never cross projects or devices). Broadcasts `{ type: 'desktop-layout' }` over the account presence socket.
- Reuse the `initialize: true` one-time migration pattern from [ADR 0030](0030-account-themes.md) and Antigravity instructions: migrate only when the browser actually has stored local data, and never overwrite an existing server record (including an intentionally empty preset list).
- Keep `localStorage` as the fast startup cache and offline fallback. Sync controllers serialize writes, reconcile on presence signals, `visibilitychange`, `pageshow`, `online`, and `mew:permissions-changed`, and avoid echo writes when applying remote snapshots. Debounce desktop layout saves by 400 ms so drag resizing does not flood the server.
- Keep guests and the browser demo isolated (guests use `localStorage` only; demo uses in-memory storage and events). Keep mobile layout restoration and multi-project panel layouts (`project-panel`) per-device and project-specific.

## Alternatives and rationale

- **Keep presets and desktop layout browser-local only:** Preserves per-device independence, but directly blocks the user's request to share and inspect their configured desktop layout and presets across browsers via the server.
- **Sync project-specific `dock.tabs` / `dock.active` inside `desktopLayout`:** Would mix open tab assignments across projects. Stripping them in `desktopLayout` preserves [ADR 0133](0133-realtime-account-tabs.md)'s per-project tab ownership while synchronizing shared geometry and panel visibility.
- **Always upload synthetic initial presets on first load:** A fresh browser would overwrite customized presets waiting to migrate from another browser. Only uploading when `readStoredLayoutPresets` / `readStoredDesktopLayout` returns persisted data avoids clobbering.

## Consequences

Signed-in desktop browsers share the same `layoutPresets` and `desktopLayout` per account on a Mew instance, and `DATA_DIR/user-ui-state.json` becomes the canonical copy once a browser with saved state connects. Separate desktop devices with different screen sizes now share the latest saved desktop arrangement and panel visibility rather than diverging independently. Local permission limits (for example, a missing `git` capability) still restrict displayed panels without overwriting the server's saved preference.

See [Browser Storage](../development/browser-storage.md#account-layout-presets-and-desktop-layout), [UI Workspace Layout](../development/ui-workspace-layout.md#workspace-panel-layout), and [Panel Layout Feature Contract](../features/appearance-accounts-operations/panel-layout-mobile-and-state-restoration.md#desktop-layout-presets).

## Decision notes

- Partially supersedes: [ADR 0134](0134-account-desktop-layout.md) (browser-only desktop geometry boundary).
- Preserves: [ADR 0133](0133-realtime-account-tabs.md) (account-and-logical-project ownership of tabs and selections).
