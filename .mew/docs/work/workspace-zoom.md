---
title: "Workspace zoom controls"
description: "Records workspace zoom controls, menu dismissal at 200%, persistence, Dock, editor footer, and Mewpet alignment, local verification, and physical-device limits."
created: "2026-11-10"
updated: "2026-12-13"
---

## Purpose and result

Added minus, percentage reset, and plus controls to the Mew menu so users can resize the workspace. The [menu contract](../development/ui-overlays.md#header-hamburger-menu) describes the available levels and local persistence. Fixed popup coordinate conversion accounts for root zoom.

## Mobile menu dismissal at 200% (2026-12-13)

At high zoom, the Korean zoom label wrapped one character per line and left little room to dismiss the menu. The [menu controls](../development/ui-overlays.md#header-hamburger-menu) now stay visible while scrolling and include a Close button.

The isolated Chromium test passed in both themes at 320 and 390 px. It zoomed to 200%, scrolled to the end, and tapped the original Close button coordinates. The zoom unit test also passed. Physical Brave testing, a project build, and deployment were outside this check.

## Verification and limits

- `node --test src/utils/workspace-zoom.test.ts` passed for restored values, invalid storage, and step boundaries.
- `node --test server/workspace-menu-ui.test.ts` passed in test-owned Chromium, including zoom changes, reset, storage, and menu bounds at 110%.
- `npm run build` passed, including TypeScript checks. `npm run lint` passed with existing warnings.
- `npm run check:docs` passed metadata validation but reported 37 missing local links elsewhere in the repository. The links in this record and the changed menu contract were inspected.
- No application server or launcher was operated. The build updates local assets; physical-device behavior and operational application remain unverified.

## November 10: Place zoom at the bottom

Moved the controls after the Mew actions into a separate section with a divider and no section heading. The [menu contract](../development/ui-overlays.md#header-hamburger-menu) owns the current placement.

The workspace menu Chromium test passed, including section order, divider, and keyboard End navigation. `npm run build` and `npm run lint` passed; lint retained existing warnings. `npm run check:docs` validated metadata and reported 38 missing local links elsewhere. The build changes local assets; no server or launcher was operated, and physical-device behavior was not checked.

## November 10: Keep the Dock at the viewport bottom

Root CSS zoom scaled the workspace height a second time, leaving a gap at reduced levels and clipping the bottom at increased levels. The viewport observer now converts the measured visible bottom to zoomed CSS coordinates and updates when the menu changes zoom. The [workspace layout contract](../development/ui-workspace-layout.md#device-safe-areas) describes the geometry. CSS zoom does not change media-query breakpoints like browser-controlled zoom.

The Chromium safe-area fixture passed at 50%, 80%, 100%, 125%, and 200%, checking the real Dock and workspace boundaries; existing fullscreen and keyboard viewport tests passed. The menu and zoom unit tests also passed. `npm run build` and `npm run lint` passed, with existing warnings. `npm run check:docs` found no description errors and reported 40 missing local links elsewhere. No server or launcher was operated. Physical Android/Brave and device keyboard behavior remain unverified.

## Mobile editor footer alignment

At reduced workspace zoom, the editor applied its zoomed height measurement as a CSS height limit. The second reduction pulled the file-size row upward and left a gap above the Dock. The editor and floating keys now convert their measurements to CSS lengths, keeping the status row between the keys and the Dock or keyboard. See the [editor input contract](../development/ui-editor-input.md#mobile-auxiliary-key-bar).

The Chromium regression failed against the previous code at 90% zoom and passed at 90%, 125%, and reset to 100% after the fix. It also checked 90% with a simulated keyboard. Five editor keyboard, floating key, fullscreen keyboard, and safe-area checks passed. The separate editor status fixture timed out waiting for its Hotview button before the change. The local build and lint passed with warnings. Documentation metadata passed, and the link checker reported 39 missing targets outside the changed documents. Physical Android Brave verification remains open.

## November 11: Place zoom at the top

Moved the separate, untitled zoom section to the top of the menu, before account and other actions. The [menu contract](../development/ui-overlays.md#header-hamburger-menu) owns its current placement.

The workspace menu Chromium test passed, including section order, divider, and Home/End navigation. `npm run build` and `npm run lint` passed; lint retained existing warnings. `npm run check:docs` validated descriptions and reported 39 missing local links elsewhere. The build updates local assets; no server or launcher was operated. Physical-device behavior was not checked.

## November 29: Keep Mewpet on the visible floor

At 90% workspace zoom in a 390 × 844 Chromium viewport, the capybara’s feet landed 84.4 px above the bottom. The motion code passed viewport measurements directly to a CSS transform that the workspace then scaled. Mewpet now converts the viewport, keyboard edge, and pointer positions to local CSS coordinates. Its speech bubble uses the same conversion. See the [Mewpet movement contract](../features/appearance-accounts-operations/mewpet-mascot-notifications-and-breaks.md#boundaries-and-limitations).

The regression failed on the original code. At 90% and 125% zoom, the revised size fixture checks the painted feet against the floor within 1 px, drag distance, the right screen edge, and the open bubble’s position. The fullscreen fixture now measures the painted feet so transparent sprite padding does not affect the result.

Six Chromium tests passed in the final sequential run, covering size and zoom, fullscreen, grabbing, animation, transitions, and bubble measurements. One concurrent run missed the upward throw in the live touch check. The local build, TypeScript checks, and lint passed with warnings. Documentation descriptions passed, and the link checker reported 38 missing targets outside the changed pages. Physical Brave and deployment were outside this verification.

Two additional checks retain existing failures. The break fixture exceeded its combined 60-second limit on both revisions. All four screen and theme combinations passed separately after the fix. The loading fixture expected 16 sprite requests and observed seven on both revisions.
