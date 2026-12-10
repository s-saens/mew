---
title: "Project catalog loading"
description: "Records project catalog loading delays, immediate saved results, Unity discovery exclusions, selection-priority cancellation, the transparent loading indicator fix, and the December cached reopen, identity-scoped stored rows, and open-intent preparation with verification."
created: "2026-11-17"
updated: "2026-12-10"
---

The project selector waited for nested discovery beneath every registered project before displaying any row. A read-only scan of the current registry reached the final registered root but did not complete within 20 seconds. This supports a filesystem-discovery delay; it does not measure the mobile network or the reported request itself.

The [registry contract](../development/architecture.md#shared-project-registry-and-my-projects) defines a fast account-specific snapshot and a full discovery response. The panel displays the snapshot as soon as it arrives and replaces it with the full result, while ignoring a snapshot that arrives late. Newly discovered projects and custom icons still depend on full discovery. The isolated regression tests hold discovery open and cover account isolation, both response orders, and eventual child discovery.

The 22 focused registry and panel tests passed, including held discovery and response ordering. `npm run build` passed. Targeted lint completed without errors and reported a React effect warning. `npm run check:docs` reported 39 existing missing or invalid links. The running application server was not restarted; its server code must be applied separately before the new snapshot endpoint takes effect. The preceding project-selection change remains incomplete as described in [its work record](project-selection-favorites.md).

## Discovery root cause

The slow registered root is a Unity project on a WSL Windows 9p mount. The discovery walk entered its generated `Library` tree. A read-only instrumented scan took 23.5 seconds, made 2,857 directory reads, and found one nested project; 2,696 reads were inside `Library`. Discovery now skips `Library` and `Temp` only in directories that contain both `Assets` and `ProjectSettings`. It still explores real Unity assets and ordinary non-Unity directories named `Library`.

The same root, scanned after the change, took 1.2 seconds and 161 directory reads and found one nested project. These are sequential local observations, not an end-to-end mobile request measurement. The Unity regression and existing registry suite passed 21 tests; targeted lint reported no errors. The server still needs a separate authorized restart for the new discovery code to run.

## Prioritizing selection

The selector starts a saved-catalog request and a full discovery request independently. Selecting a saved entry cancels the panel's discovery request and starts switching without waiting for discovery. The server stops scheduling discovery after its final caller disconnects; another active caller keeps a shared scan alive, and already submitted filesystem operations may finish. An isolated HTTP fixture held discovery while obtaining a snapshot and switching a project, and panel and registry tests cover cancellation and shared callers. These checks do not measure a real mobile session.

The priority regression suite passed 27 tests across the HTTP fixture, panel, registry, and Unity discovery. The production build passed. Targeted lint completed with one React effect warning; the documentation check reported 39 existing link errors. No server lifecycle operation or deployment was performed.

## Transparent project selector loading

The fallback shown during the catalog module download painted a strip in the shared panel background color. The selector now uses the transparent variant of the shared fallback, so the three dots appear directly on its surface.

An isolated mobile Chromium test held the module download open and verified three visible dots on a transparent background, followed by the catalog search field after release. The panel-scoped picker and shared indicator tests, production build, and lint passed. Lint reported warnings. Physical-device appearance remains unverified.

## Cached reopen and open-intent preparation — December 10, 2026

The selector still felt slow because every open remounted the catalog with no rows. It then waited for the code download and the snapshot request in sequence, and icons appeared only after full discovery. A read-only scan of the four registered roots on this host took 14–40ms, so discovery was not the main delay.

- `src/components/project-catalog-cache.ts` keeps the newest rows per workspace client. A reopened panel renders them immediately and refreshes them in the background. Snapshot rows keep known icons; a complete listing replaces them, and an older response never replaces rows from a later request.
- The deferred panel starts its code and the snapshot together. Hover, focus, or press on the project button starts both before the panel opens. The prepared module renders without a loading fallback once downloaded.
- About two seconds after the project button mounts, the browser fetches the snapshot alone. The selector code still downloads only on open intent, which preserves the startup contract for unopened tools.

Verification: new cache unit tests and a reopen regression in `project-catalog-snapshot.test.ts` passed; the reopen test fails when the cache is removed. `npm run build` passed. Lint and type checks passed with existing warnings only, and 43 focused selector, startup, and workspace tests passed. Fifteen failures in `workspace-switch-ui.test.ts`, `project-panel-scope-ui.test.ts`, and `project-shortcut-order.test.ts` occurred with and without this change. Browser timing on the live host and physical devices was not measured. No server lifecycle operation or deployment was performed.

### Stored rows across reloads

The first open after a reload could still show loading dots when no hover or idle prefetch had finished, for example with `Alt+P`. The catalog cache now also writes the newest rows to scoped browser storage, tagged with the `mew:access-version` identity. A new page renders them on the first open. Another identity ignores them, and `AppBootstrap` removes them when the access identity changes.

Verification: a happy-dom regression mounts the panel on a fresh page with stored rows and checks immediate rendering for the matching identity, no rendering for another identity, and storage of the next complete listing. The cache and panel tests (6) and 42 focused selector, startup, bootstrap, and workspace tests passed. Type checks passed, lint reported only existing warnings, and `npm run build` passed. Live and physical-device timing was not measured.
