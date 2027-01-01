---
title: "Project delivery pipelines implementation"
description: "Records delivery pipelines, command-menu results, app tabs, login and automatic return to /p:PORT shortcuts, direct rendering of shortcut apps, retirement of the host browser, and local verification."
created: "2026-11-11"
updated: "2027-01-01"
---

## Purpose and resulting behavior

Users unfamiliar with build commands need a clear path to inspect or publish their work. The [delivery design](../development/project-delivery.md) and [ADR 0165](../decisions/0165-project-delivery-pipelines.md) were written before implementation. The [feature contract](../features/terminals-agents-automation/project-delivery-pipelines.md) owns the resulting behavior and API.

The implementation adds an outcome-oriented project entry, result/publishing controls, an explicit destination review, editable ordered action/provider steps, durable scoped history, interrupted-run recovery, and encrypted provider connections. Initial remote adapters cover GitHub Actions, Git-connected Cloudflare Pages, and Google Cloud Build triggers. Their tests use synthetic responses and do not dispatch real deployments. The bundled project-setting instructions now describe these pipelines and the distinction between a local result and the remote repository version being published.

## Verification

Tests were written before the corresponding implementations for pipeline execution, provider dispatch, client scope/recovery, and the delivery screen. The focused combined integration run passed 112 tests across pipeline/action services and routes, provider services and routes, account credential lifecycle, the bundled setup skill, existing command buttons, authentication, workspace clients, and action/delivery state and result selection. A later project-deletion/replacement regression was added; the final pipeline/service-route run passed all 17 tests, including that new case. These runs cover 113 distinct non-browser tests.

The three delivery/action browser tests passed with fixture projects and mocked remote executions. Checks cover 1100 px and 320 px layouts in light and dark themes, result access, actual stage transitions, destination/revision review, cancellation without dispatch, advanced step reordering, connection drafts, unavailable Browser handling, and confirmed remote results after interruption. The final light/dark screenshots were inspected locally. No live provider deployment or physical app installation was performed.

`npm run build` passed, including TypeScript project builds, with Vite's large-chunk warning. `npm run lint` passed with existing warnings and no warnings in the delivery files; the last added regression also passed targeted oxlint. `git diff --check` passed.

`npm run check:docs` validated 798 descriptions without errors but failed on 39 existing missing links elsewhere in the working tree. A targeted link check found no errors in the seven changed documentation/skill files. These checks are local verification, not application to the running backend or deployment.

## Operational boundaries

No deployment, launcher execution, or application server lifecycle operation is authorized for this work. Applying backend changes to a running instance remains user-owned. Provider OAuth onboarding/resource discovery, automatic Git/webhook triggers, isolated runners, parallel execution, static app previews, background push, and remote artifact import remain outside this first implementation. Existing tokens/resources are required for the initial provider settings; Google access tokens can expire. Provider credentials and production deployments are not verified by mocked adapter tests. Local crash recovery blocks recorded surviving process groups, but a crash between OS spawn and PID persistence remains an uncertain window; there is no startup process killing or automatic replay.

## Unified command menu

The separate results, build, and deploy controls crowded project rows. Their entries now share the triangle command menu; choosing one closes the menu and opens the corresponding dialog for that project's root. Command-list loading errors do not block these entries. Command shortcuts, focus behavior, and ordering remain available. [ADR 0171](../decisions/0171-unified-project-command-menu.md) records the entry-point decision.

Local browser tests passed for the delivery and action dialogs, command navigation, recovery, and inactive-project scope. Keyboard unit tests passed, and light/dark screenshots at desktop and narrow widths were inspected. `npm run build` and `npm run lint` passed; lint reported existing warnings, and the final scope-test edit passed targeted oxlint. `git diff --check` passed. The broader overlay check still fails on the previously recorded image-preview backdrop assertion in `server/overlay-layers-ui.test.ts`; it fails before reaching that test's command-menu checks. The full documentation check reports existing missing links elsewhere in the working tree; changed-document links were checked separately. No deployment or application server lifecycle operation was performed.

## Command web links

Web development commands often print their local address, but the menu offered no way to open it. The menu now presents supported addresses found in each running command session's recent output and opens them in the host Browser. Captures are bounded and failures leave command controls available. A reported address is a hint: a surviving session can contain stale output, and Browser permissions and blocked Mew ports still apply. [ADR 0173](../decisions/0173-command-web-links.md) records the choice and the retained Mew Port removal.

Local regression checks passed for address filtering and normalization, capture limits and failures, project isolation, Browser permission, command shortcuts, and responsive menu operation. `npm run build` and `npm run lint` passed with existing warnings; changed production files also passed scoped lint. The documentation check validated 810 descriptions but found 39 existing missing links elsewhere; changed-document links passed separately. No development server, Mew server lifecycle operation, or deployment was run to validate a live application; the user must apply the server changes to the running instance.

## Found servers menu

The command menu now groups reported web addresses under Found servers, with their command names and direct Browser buttons. The underlying output-based discovery and its limitations are unchanged. Local command-menu and workspace browser tests passed, including project scope, Browser access, keyboard operation, and responsive layouts. `npm run build` and `npm run lint` passed with existing warnings; the documentation checker found 39 existing missing links elsewhere, and changed-document links passed separately. No server lifecycle operation or deployment was performed.

## 2026-12-01 — Local app tabs and host browser retirement

Clicking a command-reported server, terminal loopback link, or configured web result opens a tab on the viewing device. Direct users can carry the app over their existing Mew port. Mewlink users reach the same app through the device launcher and an isolated preview origin. The workspace no longer offers remote Chrome, its login screen, or a terminal-triggered browser. See the [preview contract](../development/app-preview.md), [sign-in jobs](../development/login-desktop.md), and [ADR 0230](../decisions/0230-project-app-tabs.md).

Local Chromium integration tests exercised a direct TLS tunnel exposing only the fixture Mew listener, and a Mewlink preview worker and host dispatcher. Checks covered nested routes, assets, queries and fragments, POST, and WebSocket messages. The direct fixture also verified a live Vite module update without a page reload, a single-use native handoff to a browser with an empty cookie store, scoped app credentials, and revocation of active requests. Command menus and results passed on desktop and mobile-sized viewports. A saved multi-project layout restored the project and omitted the retired browser panel.

The Mew and Mewlink builds and the Mew lint command passed locally. All 283 Mewlink Worker tests passed. Local browser tests also loaded absolute HTML asset URLs, module imports, and CSS imports through Mewlink. The documentation check validated 809 descriptions and reported the same 37 missing links as the pre-change checkout. The full UI-copy audit reported 525 entries both before and after the change. The frozen demo integration could not load its recorded Git revision in this checkout. Its menu was verified separately in Chromium at 390 px and 1440 px. Native iOS XCTest requires Xcode and was not run here.

This work did not deploy the central Worker, apply wildcard DNS or TLS, restart Mew, or exercise a real provider login. A provider redirect to a literal localhost callback still depends on the viewing device. Project apps that need their original origin can require application-specific configuration.

## 2027-01-01 — Open an app by port

Owners who know the port can bookmark `/p:4321` without first running a command in Mew. The [shortcut decision](../decisions/0309-port-shortcuts.md) and [preview contract](../development/app-preview.md) describe the login requirement and device routing.

All 24 focused tests passed. Direct fixtures covered signed-out requests, permission checks, invalid and protected ports, and logout. Chromium loaded a nested page through a TLS tunnel with its query and fragment, module imports, POST and WebSocket traffic. A simulated Mewlink launcher passed both root and nested shortcuts to the installed app separately from anonymous shares.

TypeScript, documentation checks and diff checks passed. Repository lint passed with warnings outside the changed files. The central launcher source was unavailable in this checkout. No production build, deployment, server restart or live Mewlink test took place.

### Login at the requested app URL

Direct browser visits previously ended with a plain HTTP 403 when signed out. The [preview entry](../development/app-preview.md#direct-and-tunneled-connections) now shows the standard login screen and resumes after sign-in. Chromium exercised the real password form and session cookie against an isolated host. A wrong password sent no request to the local app. Successful login opened the requested page with its query and fragment. Clearing cookies and reloading brought back the login screen. A separate test simulated a direct Mewlink callback and verified the return URL.

Thirty of 31 focused tests passed. The startup grouping test reported eager loading of `shared/agent-notification-rules.ts`. An isolated copy of the previous commit, `0ee88d2e`, reproduced the same failure. TypeScript and lint passed with existing lint warnings. No production build, deployment, restart or live central login was performed.

### Shortcut apps without a frame

A document editor on port 4321 reported `Cannot read properties of null (reading 'body')` through `/p:4321`, because the sandbox separated it from its child frames. [Shortcut pages](../development/app-preview.md#shortcut-pages) now run on the Mew origin. An earlier version in `cbf77841` moved apps to a hostname per port. It was reverted because the owner wanted the address to stay the same.

The running editor was opened on `localhost` and through an isolated Mew host at a phone-sized viewport, with write requests blocked. Screenshots of its 2-page and 23-page documents were byte-identical, with the same loaded fonts and images and no console errors. Saving and PDF export were not exercised against the real documents.

Chromium tests cover child frames, unprefixed images, storage kept apart from Mew, modules, POST, WebSocket, route changes with reload, and sign-in. Request tests cover cookies, redirects, foreign origins, the confirmation page and logout. No production build, deployment or restart took place.

### Shortcut security review

The review treated local apps as trusted and looked for ways in from outside. Attack scripts against an isolated host reproduced three faults in `6513eb26`, which was already running on the owner's host:

- The session token in an app page worked without the login cookie, for as long as the login lasted. Anyone who obtained the page source could reach the app. The token now requires the login that opened the page.
- A signed-out owner who followed a link from another site went straight to sign-in and then to the app, without the confirmation page. Confirmation now comes first.
- An app could register a service worker through a relative path. The host now refuses worker scripts.

Requests without a login, or with an invalid one, could not reach an app through seven HTTP methods and seven spellings of the address. Unauthenticated requests to the public Mew address for the app, its API, project data and the terminal socket were refused, and no response came from the CDN cache. The fixes are not built, deployed or running yet.

### Direct address security review

The review covered the login of a Mew host published through a Cloudflare tunnel. Without a login, its APIs, terminal and agent sockets were refused. Three faults were reproduced and fixed:

- Ten requests with a made-up token blocked everyone's second sign-in step for 15 minutes. Unknown tokens now count only against their sender.
- Unexpected errors returned the stack trace with local paths. Visitors now see only the status.
- A malformed cookie caused a server error. Mew now ignores that cookie.

Repeated wrong passwords can still block password sign-in for a known login ID. Mewlink sign-in and existing sessions keep working. The fixes are not built, deployed or running yet.
