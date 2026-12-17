---
title: "Remove Dock function-key shortcuts"
description: "Records removal of Dock function-key selection and verification of F2 availability."
created: "2026-12-17"
updated: "2026-12-17"
---

Removed global F1–F12 Dock selection and excluded function keys from the app fullscreen keyboard lock, allowing existing F2 rename handlers to receive input. See the [workspace contract](../development/ui-workspace-layout.md).

The keyboard-lock regression test and documentation checks passed. The existing desktop keyboard UI tests failed because `src/utils/desktop-keyboard.ts` is missing; the Dock UI test failed an unrelated layout assertion before reaching its F2 check. No deployment was performed.
