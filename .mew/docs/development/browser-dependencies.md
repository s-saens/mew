---
title: "Chromium dependencies for UI tests"
description: "Defines the optional Chromium setup and check for UI tests and explains the browser-free host installation and startup path."
created: "2026-11-05"
updated: "2026-12-01"
---

Project app tabs and provider sign-in use the viewing device's browser. Source and prebuilt installation, update, and server startup do not prepare a host browser, virtual display, or encoder.

## Prepare Chromium for tests

From the source checkout, run `npm run browsers:install` to prepare the Playwright-pinned Chromium and headless shell. Run `npm run browsers:check` to check the existing executables and libraries. On Linux, installing missing browser libraries may require network access and system-package privileges. `MEW_CHROMIUM_EXECUTABLE` selects an explicit compatible executable. The [browser testing guide](browser-testing.md) covers discovery and isolated launches. [ADR 0230](../decisions/0230-project-app-tabs.md) records the change in runtime requirements.
