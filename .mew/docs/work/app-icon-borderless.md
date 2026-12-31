---
title: "Remove the square border from installable app icons"
description: "Records the transition from borderless Midnight install icons to a shared rounded favicon, loading logo, web app icons, and Windows installer icon. Covers rounded black direct-host launch icons, the Android status bar badge, mark sizing, local verification, and deployment status."
created: "2026-10-28"
updated: "2026-12-31"
---

## Purpose and results

Removed the outer square border from the app icon installed on the home screen. Preserved the existing background and the internal mark's color, size, position, and stroke width in the 180, 192, and 512px PNGs. The favicon and full loading logo were not changed. The current requirements are owned by the [Installable web app UI contract](../development/ui-recovery-feedback.md#installable-web-app-and-startup-guidance).

Applied a transform to the existing paths in `public/favicon.svg` that translates them by 20% of the canvas size and scales them by `크기 × 0.6 / 64`. First reproduced the PNGs with their existing borders using CairoSVG and confirmed pixel matches with the originals at all three sizes, then generated PNGs from the same SVG with only the border excluded.

## Verification and application

- `node --test server/app-install-manifest.test.ts`: 5 checks passed. Checks verify that the outer margins at all three sizes contain only the opaque background color and that the internal mark's size and position are preserved. They also check existing manifest and Apple touch links and PNG dimensions. Confirmed that the pre-change PNGs failed the border check at all three sizes.
- Opened the changed 512px PNG directly and confirmed that the border was removed.
- Compared pixels at all three sizes against the Git originals and confirmed that the internal mark was identical and all changed pixels were the background color.
- `npx tsc -b` and `npx oxlint server/app-install-manifest.test.ts`: passed.
- `npm run check:docs`: 506 descriptions passed without errors. The full link check failed due to 18 existing links to missing documents unrelated to this work. The two changed documents have no link errors.

App builds, deployment, and server starts, stops, and restarts were not performed. The running app requires the user to build and apply the changes, and Mewlink central resources require separate deployment. The update timing for existing installed icons and their actual appearance on Android and iOS home screens were not verified on physical devices.

## Follow-up change: midnight background

Following a request on 2026-10-28, replaced the solid background with the default midnight static gradient. Used the default palette in `shared/theme.ts` and `themeBackgroundImage()` to blend purple and teal into a navy background at 135°. Used the same `inset: -8%` area as the app background and generated PNGs at all three sizes in isolated Chromium without animation. The internal mark's original paths, colors, and transform and the borderless shape are preserved. The solid-background pixel comparison above records verification of the earlier change. Moved the pure function `themeBackgroundImage()` to `shared/theme.ts` and re-exported it from the existing frontend entry point so the icon checks and app use the same background calculation.

- `node --test server/app-install-manifest.test.ts`: 5 checks passed. Verified that the outer margins at all three sizes match the default midnight gradient and are opaque, and that the mark's size and position and installation metadata are preserved. The existing solid-color PNGs failed the new background check at all three sizes.
- `node --test server/app-install-manifest.test.ts src/utils/theme-color.test.ts`: 22 checks passed. Existing theme calculation and application regression checks also passed after moving the shared background function.
- Opened the changed 512px PNG directly and checked the static navy, purple, and teal background and internal mark.
- `npx tsc -b` and `npx oxlint shared/theme.ts src/utils/theme-color.ts server/app-install-manifest.test.ts`: passed.
- `npm run check:docs`: 506 descriptions passed. The full check failed due to 18 existing links to missing documents; link checks for the documents changed in this work passed.

Builds, deployment, and icon updates on actual installed devices were not performed.

## 2026-12-02 rounded workspace icon

Windows users saw a square tile when the operating system displayed the supplied icon as drawn. The favicon now defines a rounded navy gradient tile around the original mark. Desktop install icons include transparent corners. Maskable icons extend the gradient to the edges for platforms that crop the tile. The homepage, Mewlink dashboard, loading indicator, and Windows wizard use the same artwork. See the [icon contract](../development/ui-recovery-feedback.md#installable-web-app-and-startup-guidance) and [Windows wizard](../development/windows-installer.md).

Local checks covered the favicon and all five PNGs, the seven ICO sizes from 16 to 256 px, and the loading, homepage, and dashboard views. Generating the PNG and ICO assets a second time produced identical files. The host and central builds, type checks, lint, and icon regressions passed. The Windows wizard suite passed six tests, including packaging and icon verification. Five other tests could not launch Windows PowerShell 5.1 from the Linux test environment. Wiki metadata passed. The link checker reported 37 missing targets elsewhere in the repository.

Verification covered the built assets. Windows desktop installation and a signed installer build remain unverified. Deployment was disabled.

## 2026-12-02 smaller symbol

Scaled the mark and its stroke to 90% around the center of the tile to give the symbol more room. The [icon contract](../development/ui-recovery-feedback.md#installable-web-app-and-startup-guidance) specifies its dimensions.

A pixel regression detected the larger mark before the change and passed for the resized favicon and all five PNGs. The seven Windows ICO frames also matched the expected bounds within one pixel. The host and Mewlink builds, loading indicator and Windows icon tests, and lint passed locally. Both builds included the updated artwork. Wiki metadata passed, and the link checker reported 37 existing missing targets elsewhere. Deployment was disabled.

## 2026-12-27 direct host launch screen

The [direct host manifest](../development/ui-recovery-feedback.md#installable-web-app-and-startup-guidance) now requests a black background and framed white icons to remove the colored tile at launch. The browser may still show the app name. All 12 manifest and Chromium pixel checks passed locally, including the maskable frame bounds. No build, deployment, Mewlink change or Android device verification took place.

## 2026-12-28 rounded black launch icons

Removed the white frame and restored the favicon’s mark proportions on black. Regular icons have rounded corners. Android can apply its own mask to the opaque version. All 12 local manifest and pixel checks passed. No build, deployment or Android device check took place.

## 2026-12-31 smaller install logo

Reduced the centered mark by 20% in both launch variants to give Android icons more padding. All 12 local manifest and Chromium pixel checks passed. Build, deployment and Android device verification were skipped.

## 2026-12-31 status bar badge

Web Push passed the colored tile as its badge, and Android showed a white square in the status bar. The icon generator now also writes a transparent white mark for the [notification badge](../development/ui-recovery-feedback.md#installable-web-app-and-startup-guidance). Local worker and Chromium pixel checks cover the reference and the shape. Build, deployment and Android device verification were skipped.
