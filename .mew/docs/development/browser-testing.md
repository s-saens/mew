---
title: "UI browser testing with Chromium"
description: "Defines how to prepare and run isolated Playwright Chromium UI tests, including executable selection, cleanup, and execution restrictions."
created: "2026-11-04"
updated: "2026-12-01"
---

Mew's normal UI tests under `server/*-ui.test.ts` use Playwright's Chromium or an installed Chromium executable through Playwright. `server/test-browser.ts` owns the shared `connectTestBrowser()` helper. Each call launches an isolated headless browser with Chromium sandboxing enabled and a 15-second startup timeout. The caller owns the returned browser and must close it during test cleanup.

## Prerequisites and executable discovery

After `npm ci`, run `npm run browsers:install` before browser tests; `npm run browsers:check` checks readiness without installing. Default preparation requires Chromium and its headless shell pinned by the installed Playwright dependency even if system Chromium exists. Overrides and platform prerequisites follow the [browser dependency contract](browser-dependencies.md).

The helper uses `domBrowserExecutable()` from `server/browser-dom-executable.ts`. Discovery checks `MEW_CHROMIUM_EXECUTABLE`, the legacy `MEW_BROWSER_EXECUTABLE` override, Playwright's bundled Chromium, then installed Chromium locations. Overrides must be absolute executable paths. Test selection follows this automation policy even when a fixture uses an external URL.

An Obscura installation or running CDP service is not required. `MEW_TEST_BROWSER_CDP_URL` and `MEW_DOM_BROWSER_EXECUTABLE` are no longer used. If the legacy override previously pointed to Obscura, remove it or set `MEW_CHROMIUM_EXECUTABLE` to Chromium. Prefer the purpose-specific override. Missing executables, invalid overrides, and launch failures leave browser verification incomplete; report the actual error.

## Writing and running tests

Import `connectTestBrowser` from `./test-browser.ts` in normal UI test files. Create the test's contexts and pages from the returned browser and register cleanup immediately:

```ts
const browser = await connectTestBrowser()
t.after(() => browser.close())
const page = await browser.newPage()
```

Closing this browser closes its contexts and terminates the test-owned browser process. Tests can also close individual contexts or pages earlier. The helper does not attach to an existing browser or manage an external browser service.

Run the focused Node test files relevant to the change. Browser tests may launch their isolated test browsers; follow the repository's [execution rules](getting-started.md#execution-and-verification). Build/Deploy selections authorize their corresponding operations under those rules. They do not authorize the Mew launcher or application server start/stop/restart. Run the selected project build and applicable tests, lint, and [document checks](../README.md).

Tests under `server/` use the Node TypeScript configuration without DOM globals. In Playwright callbacks, obtain the document through the evaluated element's `ownerDocument`, as required by the [development rules](getting-started.md#execution-and-verification).

## Scope and limitations

The helper launches test-owned browsers for UI and integration fixtures. The running workspace uses the viewing device’s browser for project apps and authorization. Native RTC and platform-specific checks have their own fixtures.

Helper unit tests verify browser selection and launch behavior without launching a browser. They do not establish that every UI assertion or screenshot passes. Record actual browser results and remaining blockers separately from build success. [ADR 0137](../decisions/0137-browser-purpose-routing.md) records browser selection by purpose, building on the [Chromium restoration](../decisions/0136-chromium-browser-restoration.md).
