---
title: "Compact Dock slots"
description: "Records compact Dock slot sizing and the removal of the Remote browser button, with local regression results and verification limits."
created: "2026-11-16"
updated: "2026-12-01"
---

# Compact Dock slots

Compact workspace Dock buttons now share the available width without gaps, making the selected background fill its slot. Buttons retain a 32px minimum and horizontal overflow remains scrollable. The current behavior is specified in the [workspace layout contract](../development/ui-workspace-layout.md#mobile-dock-and-panel-switching).

The browser regression test passed for adjacent growing slots and narrow overflow. `npm run build` and `npm run lint` passed, with existing lint warnings. `npm run check:docs` found no description errors but reported 39 existing repository link errors, including missing MOC paths. No deployment or server lifecycle operation was performed. Actual device and running workspace visual checks were not performed.

## December 1 · Remote browser button

The workspace registered Remote browser in both the header menu and the Dock for users with browser access. The Dock now drops the button from its default items and saved preferences. Users open the panel from **Menu → Remote browser**. See the [Dock contract](../development/ui-workspace-layout.md#mobile-dock-and-panel-switching).

All 18 focused tests passed, including desktop and mobile Chromium checks for the menu entry, permission changes, and Dock settings. The build passed, and lint completed with warnings. The documentation check found 37 existing broken links outside the changed files. Verification was local.
