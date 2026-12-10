---
title: "Project selection panel appearance"
description: "Records project selector appearance, add controls, the mobile current-project highlight, and browser verification of project name priority and left-truncated paths, and the 36px header, tab bar, and selector heading alignment."
created: "2026-11-17"
updated: "2026-12-10"
---

The panel-scoped project selector now exposes the workspace background and hides the underlying project while open. Its title bar matches the project panel height and colors, and the Korean title reads **프로젝트 선택**. The current layout contract is in [workspace layout](../development/ui-workspace-layout.md).

Local verification: the Korean copy test and the browser tests for adding a panel and preserving independent workspace state passed. The browser test for existing workspace controllers confirmed that the underlying panel is hidden, but later timed out waiting for the selector to close after interaction with another panel. The current project selection draft and its remaining regressions are documented in [project selection favorites](project-selection-favorites.md). Lint completed with warnings. The documentation metadata check passed; the repository link check reported 40 errors involving existing missing paths and an asset URL. The build passed locally. No server was restarted and no deployment was performed.

## Mobile panel and project paths

The mobile selector now uses a transparent surface over the theme background, with Add beside Close. The add dialog offers New project, Git clone, and Browse. Registered projects outside the server's managed root show their paths beside their names; the server checks the actual managed root, including a symlinked root. The [navigation contract](../development/ui-project-navigation.md) describes the current controls.

Local verification covered project registration, project path labels, the add dialog, and panel-scoped selection and focus. Lint completed with warnings. The documentation metadata check passed; the link check reported 39 existing missing targets and an asset URL. The build passed locally. The build updates browser assets served from `dist/`; server source changes require a separate server reload. No server was restarted and no deployment was performed. Physical-device appearance remains unverified.

## Mobile current-project highlight

The full-screen selector now extends the current project's background across the panel while keeping its controls aligned with the other rows. See the [navigation contract](../development/ui-project-navigation.md#header-project-switcher).

The Chromium regression reproduced the 12px left gap before the change and verified both edges at 390px afterward. The build passed, and lint completed with warnings. Documentation descriptions passed validation. The link check reported 39 existing errors. Verification used a local browser fixture. No server was restarted and no deployment was performed.

## Project names in narrow rows

At 240px, a long external path shortened even an ordinary name such as `BookStorage`. The catalog now gives the name priority and clips the beginning of the path. See the [navigation contract](../development/ui-project-navigation.md#header-project-switcher).

The Chromium path regression reproduced the original clipping and passed after the fix. It also verified that an oversized name leaves room for a path suffix and the row controls. The catalog panel test and build passed. Lint completed with warnings. The broader sidebar test failed at its menu-role assertion on both the previous layout and the updated layout. Documentation metadata passed, with the same 39 link errors as before the change. Verification was local.

## Uniform 36px top rows — December 10, 2026

The app header was 44px at widths of 768px or more, while panel tab bars, panel title bars, and the project selector heading were 36px; the mobile full-screen project panel heading was 44px. All of them are now 36px at every width. The mobile panel heading buttons shrink from 36px to 32px to fit. The [layout contract](../development/ui-workspace-layout.md) owns the measurement.

Verification: `workspace-safe-area-ui.test.ts` now asserts a 36px header at every scenario width and passed. `multi-project-app.browser.test.ts` passed after its compact Sidebar check waited for the deferred search control; without the wait it failed intermittently (2 of 5 runs) with this change and passed 4 of 4 runs at the previous heights. `project-board.browser.test.ts` passed. `header-controls-ui`, `project-sidebar-ui`, `header-menu-switch-ui`, `action-menu-ui`, and `dock-maximize-ui` fail identically with the previous heights. `npm run build` passed. Visual review on a physical device was not performed.
