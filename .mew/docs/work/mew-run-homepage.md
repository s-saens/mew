---
title: "Mew.run homepage and Mewlink subdomain work"
description: "Records the homepage and Mewlink origin split, setup-first screenshot gallery, cached layout repair, Windows installer and connection tab changes, and homepage and install titles, with local and production verification."
created: "2026-11-11"
updated: "2026-12-02"
---

# Mew.run homepage and Mewlink subdomain work

## 2026-12-02 homepage and install titles

The [homepage](../features/mew-run-homepage.md#page-composition-and-copy) and [installed workspace](../development/ui-recovery-feedback.md#installable-web-app-and-startup-guidance) use the same lowercase name, `mew`, in browser tabs, homepage link previews, and web app installation prompts.

The host and central builds, type checks, lint, seven host tests, seven Worker tests, and five homepage Chromium tests passed locally. Wiki metadata passed. The link checker reported 37 missing targets elsewhere in the repository. Deployment was disabled.

## 2026-11-25 setup guide and theme switch

The homepage now presents a curl-first installation panel and three Mewlink connection steps beneath the hero. The GitHub release lists the versioned shell installer and matching runtimes. The homepage labels curl as a release preview and points to source setup for regular use. The [homepage contract](../features/mew-run-homepage.md) defines the guide and theme behavior, and [ADR 0216](../decisions/0216-homepage-local-controls.md) records the decision to allow the local controls script.

Both builds, the central type check, and three Worker tests passed. Two Chromium tests verified four viewport widths, system themes, keyboard theme switching, persistence after reload, exact clipboard contents, the JavaScript-disabled guide, and the offline preview. The 320px guide was inspected in both themes. Lint passed with warnings. Documentation metadata passed and the link check reported the same 39 missing targets as before.

Verification was local. No installer execution, physical-device setup, or production deployment was performed.

## 2026-11-25 navigation logo contrast

The shared SVG favicon rendered white under a dark device preference while the homepage navigation stayed light. The header now applies a dark treatment to the logo. The [homepage contract](../features/mew-run-homepage.md#responsive-and-accessibility-requirements) defines the expected contrast.

The Chromium regression failed on the original styles and passed with the fix at 320, 390, 768, and 1440px under both color schemes. The browser test also checks that the workspace screenshot loads at its declared aspect ratio, which accommodates the current higher-resolution image. Both builds, the central type check, and three homepage Worker tests passed. Lint passed with warnings. The documentation check passed metadata validation and reported the same 39 missing links as before the change.

Verification was local. The production homepage remains on the deployed version.

## Purpose and design

The user requested a public homepage and a separate Mewlink entry, then specified design documentation before implementation and a polished one-page layout using translucent and blurred containers. The [homepage specification](../features/mew-run-homepage.md) defines composition, content, material, and acceptance criteria. [ADR 0167](../decisions/0167-homepage-and-mewlink-subdomain.md) records the origin and compatibility decision.

## Investigation

- Read project entrypoints and execution restrictions, then selected current remote access, central operations, browser testing, and domain decisions by document descriptions.
- Confirmed both parent and private central checkouts use `main`; both contain unrelated pending work. Preserve that work and commit only task-owned changes.
- Read-only Cloudflare MCP inspection found active apex/app Custom Domains on `mewlink` and no `link.mew.run` binding or DNS record. Current deployed central settings still use the apex. No infrastructure was changed.
- Code inspection found existing login/root/dashboard behavior that can be retained, legacy protocol preservation requirements, a single-redirect host address resolver, and native iOS origin allowlists that require coordinated source updates.
- The linked decision-index path `.mew/docs/decisions/README.md` is absent in the current working tree and already appears as a pre-existing deletion. The existing numbered decision directory is present; no replacement index was invented.

## Implementation and verification

Design documentation was written and committed before implementation (`dfea27d`). The implementation keeps one Worker with a script-free apex homepage, distinct homepage asset routing, the new canonical central origin, exact legacy protocol support, and the original app/OAuth/identity/key/database boundaries. Existing saved host registrations are unchanged. New registrations and displayed public addresses use `link.mew.run`.

The homepage uses local typography, a real tracked split-workspace screenshot, translucent navigation and note panels, editorial workflow rows, and a larger frosted Mewlink panel. It loads no management script or account request. A route-collision regression preserves a valid old `/homepage/laptop` device address instead of treating every `/homepage/*` path as a public asset.

The parent Mew settings expose independent host and central builds plus an operator-only publishing action/pipeline. The private central build copies its screenshot/font dependencies from the matching parent checkout and emits a downloadable single-file HTML preview with embedded assets and license, so visual inspection needs no application server. Native iOS source normalizes saved old-domain URLs while preserving IDs/labels, updates app-bound domains and origin checks, and retains the isolated app-frame boundary. A new endpoint namespace revalidates its static cache; browser authentication can require sign-in again.

The initial `npm run check:docs` found 801 descriptions with no metadata errors and 39 existing link errors, primarily missing MOC/index paths and a moved repository-split task. None named the three new design documents. Those unrelated missing paths were preserved.

| Check actually performed | Outcome |
| --- | --- |
| New homepage Worker tests before implementation | Three expected failures: old apex redirected instead of serving the page |
| Host/iOS affected behavior before implementation | Expected failures in old canonical addresses, registration defaults, and domain declarations |
| Parent `npm run build` | Passed, including TypeScript; existing large-chunk notices remain |
| Central `npm run build` | Passed; homepage HTML/CSS and screenshot/font assets emitted |
| Central `npm run types` and `npm run check` | Passed |
| Focused central suites: homepage, domain split, preconnect, origin migration, username, OAuth bridge, email login | 42 tests in 7 files passed |
| Host address, registration-network, and agent-startup tests | 43 tests passed |
| `node --test apps/ios/bridge.test.mjs` | 7 tests passed |
| New homepage browser test against built artifacts | Passed with JavaScript disabled at 1440, 768, 390, and 320px; image loading, touch size, overflow, keyboard skip link, absence of management requests, and server-free downloadable preview assets/license checked |
| Visual inspection of browser captures | Desktop and mobile layouts inspected; mobile connection illustration spacing adjusted and browser test rerun |
| Parent `npm run lint` | Passed with existing warnings; scoped changed code lint passed without warnings |
| Mew actions/pipeline schema and action references | Three actions and one publishing pipeline validated without execution |
| iOS `Info.plist` parsing and scoped whitespace checks | Passed |
| Final `npm run check:docs` | 801 descriptions, 0 metadata errors; the same 39 pre-existing link errors, with no new link failures |

Browser fixtures load built assets with intercepted requests; they test layout and resource behavior. Worker tests separately verify CSP, cookie stripping, public caching, and HEAD behavior. An independent read-only code review found no blocking routing, security, or packaging issue.

The full parent test suite and the full central browser/P2P suite were not run. These focused checks do not establish real OAuth-provider login, external-network direct connectivity, or native iOS runtime behavior.

The private central implementation is recorded in commit `ad25e62`. The parent records host/native compatibility, Mew actions, and canonical documentation separately. Mixed files were staged by task-only patches; existing notification, image, documentation, and other pending changes were preserved. No push was performed.

## Initial operational boundary (superseded)

At the first handoff, the repository prohibited agent deployments, launcher execution, and server lifecycle operations. Live domain attachment before compatible code was applied would have exposed a rejected origin, so domain/certificate application was left to the operator. The user subsequently requested correcting that priority and deploying; [ADR 0168](../decisions/0168-request-build-deploy-authorization.md) replaces the build/deploy prohibition. Separate server lifecycle and native-platform boundaries remain.

This Linux environment has neither Swift nor Xcode. XCTest, native iOS builds, and physical-device login/P2P checks were not run. The added native tests remain a release gate rather than a claimed pass.

## 2026-11-11 authorized production deployment

After explicitly requesting that Deploy on authorize deployment, the user requested publishing this site. The agent ran the documented `npm --prefix mewlink run deploy` workflow, including the demo build, central frontend build, D1 migration check, reserved-username check, and signing-key guard. The command completed successfully at approximately 10:03 UTC (19:03 KST).

Deployment used exported committed sources: parent `7beca9b2298884a83a8498a8b07abdfd740f77ea` and private central `8c0f5d6ba1709d742ec9204ad42d1e6fec04ac2b` (including homepage implementation `ad25e62`). The exports were plain protected temporary directories, with no new branch or Git worktree. Third-party dependencies were reused while `@mew/*` resolved only to exported packages; the original Git object store supplied pinned demo blobs. Existing uncommitted notification, editor, image, and other source changes were excluded from publication and preserved in the original working folders.

Protected credential/state copies used mode 0600 and were removed after deployment. The saved signing fingerprint was unchanged, and deployment state was reconciled without printing credential values or rotating keys. No push, launcher invocation, or host server lifecycle operation occurred.

Cloudflare production version: `48d8d26e-95c8-404e-bcae-1371a113bf70`, receiving 100% of traffic. MCP verification confirmed `link.mew.run` as a production Custom Domain on the existing `mewlink` Worker, its proxied Worker-managed DNS record, the existing four domains, and preservation of `*.preview.mew.run/*`. Runtime origins now match the committed configuration: homepage at the apex, central at `link`, original app origin, both legacy central origins, and unchanged OAuth/email identity namespaces.

| Production/local check actually performed | Result |
| --- | --- |
| Documented deployment from committed exports | Completed successfully; no pending D1 migrations, existing DB/key retained |
| Exported central `npm run check` and seven focused suites | Passed; 42 tests |
| Apex GET/HEAD | 200, correct homepage, empty HEAD body, retained `script-src 'none'` policy |
| Six homepage image/style/font/favicon assets | All 200 |
| `link.mew.run` GET/HEAD and anonymous account endpoint | 200; anonymous account is `null` |
| Ten legacy dashboard/device/share/demo and asset-name-collision redirects | 308 with path and query preserved |
| Internal app configuration | Canonical `link.mew.run`; unchanged `app.mew.run` |
| Public signing keys at current and two legacy origins | All match the predeployment pinned fingerprint |
| Real Chromium over public HTTPS | Homepage and real screenshot load at desktop/mobile width; no horizontal overflow; Mewlink shows login with no device list or page exceptions |
| Cloudflare MCP | Production deployment/version, domain, DNS, public origin settings, and retained preview route confirmed |

The live browser receives the existing Cloudflare Insights beacon injected by the provider. An initial smoke assertion counting every DOM script therefore failed; inspection identified that provider beacon. The site ships no application or account script, and the corrected live check distinguishes provider injection from application bundles without weakening CSP or changing analytics settings.

Signed-in root redirection and private-dashboard authorization were verified by automated Worker tests, not by logging into a real user account. Actual provider login, external-network P2P, and iOS runtime/release checks remain unperformed. Host address and agent-context server modules require the normal separately authorized host application/restart procedure to load; this central deployment does not restart local Mew. Repository guidance/configuration is saved for subsequent context reads.


## 2026-11-26 public-main demo deployment

The old demo revision was unavailable from the public Git repository and blocked the central deploy before upload. The demo build now fetches public `main` and generates the index, initial copy, and verified file bodies from one commit. The build uses the increased gzip budgets in the [demo contract](../development/demo.md#full-file-list-and-on-demand-body-loading) and records the revision in `repository-revision.json`.

The host and demo builds passed. The isolated central type check and 37 focused tests passed across the snapshot, distribution, central routing, homepage, and deployment helpers. Lint passed with warnings. The documentation check passed description validation and reported 39 existing link errors, including one in an unrelated untracked task.

The documented deploy workflow ran from temporary source exports with unrelated working-tree changes excluded. It applied the pending D1 migration `0009_account_mfa.sql` and published Worker version `3a0646d7-3f21-467b-909c-2453d422768b`. The saved signing-key state matched before and after deployment. Chromium opened the live homepage, loaded its screenshot, and reached the demo editor through the Mewlink frame. HTTPS checks verified the homepage HEAD response, anonymous account endpoint, apex demo redirect, published revision `a8cbe6456155767cc65215caef74287bbb6a4796`, and the content hash of a lazily served demo file. Authenticated and native-device flows were outside this check.

## 2026-11-26 platform and connection tabs

The installation and connection guides now use two independent tab groups. The platform guide shows the relevant terminal and commands. The connection guide shows the selected provider’s instructions. The homepage requests versioned CSS and controls to prevent new markup from using older cached assets. Previous asset paths remain available for cached pages.

The host build, isolated central build and type check, and six focused Worker and Chromium tests passed. Chromium covered 320 px layout, command wrapping, keyboard tabs, exact clipboard text, and the script-free fallback. Lint passed with existing warnings. The documentation check passed metadata validation and reported 39 existing link errors.

The central deployment used temporary source exports and published Worker version `d30b0512-70ca-4524-8ed2-0029dbc473a0`. Live mobile Chromium verified all six tabs, command wrapping and copying, the Mewlink deep link, and versioned asset responses on `mew.run`. Android Brave itself was outside the check.

## 2026-11-26 Android Termux tab

The platform guide now includes Android (Termux), with the published experimental installer command and a link to the Termux instructions. The four platform tabs fit one row at 320 px. The homepage uses a new stylesheet URL for this layout.

The host and isolated central builds, central type check, lint, and six focused Worker and Chromium tests passed. Documentation metadata validation passed, with 39 existing link errors. The installer download returned HTTP 200.

Production Worker version `fe3b34f7-b4e9-4dee-965a-0fa80a7f8f02` served the new stylesheet. Mobile Chromium verified the tab row, command wrapping and exact clipboard text, and the `#android` deep link. The installer was not run on an Android device.


## 2026-11-26 homepage visual refresh

The homepage now leads with a shorter introduction and three tracked product screenshots. The carousel starts with the mobile document view on narrow screens and the desktop workspace on wide screens. The guide uses compact icon-only copy controls beside their commands. Fresh CSS and script URLs identify the new markup.

The host and central builds, central type check, lint, and seven focused Worker and browser tests passed. Tests covered script-free fallback, offline preview, exact clipboard text, keyboard and button navigation, and the absence of autoplay. The documentation check passed metadata validation and reported 39 existing link errors.

Production Worker version `82a6105c-d837-4c99-b5aa-500a4537c3ea` served the refreshed homepage. Live Chromium checks at 390 px and 1440 px verified the screenshot assets, emulated touch swipe, keyboard and button navigation, and icon copying. Physical Android Brave was outside these checks.

## 2026-11-26 demo link label

The homepage hero labels the link **Try demo** so visitors can identify the sample workspace before opening it. The [homepage contract](../features/mew-run-homepage.md#interaction-and-destinations) lists the destination.

Both builds, the central type check, and seven focused Worker and Chromium tests passed. Chromium checked the exact link name and destination at four viewport widths. Lint passed with warnings. The documentation check passed metadata validation and reported 39 existing link errors. Verification was local.

## 2026-11-26 installation and connection guidance

A public homepage fetch showed that curl, Termux, Mewlink, and Tailscale already had setup panels. The updated source adds platform prerequisites, first-owner setup, and publication status for native Windows and npm. Mewlink now distinguishes host registration from visitor login. Tailscale explains the host's actual port, the HTTPS prompt, and mobile client support. The [homepage contract](../features/mew-run-homepage.md#page-composition-and-copy) links the full procedures.

The host and central builds, central type check, four Chromium tests, three Worker tests, and lint passed. The documentation check passed metadata validation and reported 39 existing link errors. The central build produced the standalone homepage preview. Verification used local fixtures and did not publish the homepage or run any Mew installer.

## 2026-11-26 setup guide placement and screenshot gallery

The install and connection guides now follow the introduction so visitors reach setup before the screenshots. The screenshot gallery shows the desktop workspace across the first row and centers the mobile document and agent views side by side below it. All three figures keep their captions and natural image proportions. [Homepage contract](../features/mew-run-homepage.md#page-composition-and-copy).

The host and central builds, central type check, three Worker tests, and four Chromium tests passed. The gallery regression failed on the previous section order and passed at 320, 390, 768, and 1440 px. The browser suite also checked image loading with JavaScript disabled, the standalone preview, and the setup tabs and copy controls. Lint passed with warnings. Documentation metadata passed, with 39 existing broken links reported by the link checker.

The documented deployment workflow published Worker version `fc0eb20e-96c9-4556-841d-1aaf9ff4e38b` from isolated committed-source exports. The release includes the previously committed setup guidance. D1 had no pending migrations, and the saved signing-key fingerprint stayed the same.

Live Chromium verified the guide order, screenshot layout, image loading, and absence of horizontal overflow at 390 and 1440 px. It also verified the install tab and command copy. The public stylesheet, script, and Mewlink entry returned HTTP 200. Public signing keys matched the saved fingerprint, and the demo still reported revision `a8cbe6456155767cc65215caef74287bbb6a4796`. These checks covered public browser access.

## 2026-11-26 cached screenshot layout correction

A reported Android Brave capture showed the older “Try in browser” page with screenshots above setup and images extending beyond the viewport. The previous verification covered fresh markup. Combining the earlier carousel HTML with the current aliased stylesheet reproduced a 2592 px image and a 2608 px document at a 390 px viewport. The stylesheet had removed the selectors that constrained images in the older markup.

The updated styles support both markup versions, constrain every workspace image, and place setup before screenshots even with scripts disabled. The local script restores document order for older markup when scripts run. HTML and mutable CSS/script aliases now require cache revalidation. The gallery uses one tinted frame with the desktop capture beside two mobile captures on wide screens, and the desktop capture above the mobile pair on narrow screens. The [homepage contract](../features/mew-run-homepage.md) owns these behaviors.

The host and central builds, central type check, three Worker tests, and five Chromium tests passed. The cached-markup regression failed before the fix and passed with scripts enabled and disabled at 320, 390, and 1440 px. Fresh-layout checks passed at 320, 390, 768, and 1440 px. The script-enabled check also verified document order. Lint passed with existing warnings, and focused lint for the changed central scripts and tests passed. Documentation metadata passed with 39 existing broken links.

Verification is local. Deployment was disabled for this request. The current build includes a standalone `mewlink/dist/homepage-preview.html` for review. Physical Android Brave verification remains pending.

## 2026-11-27 Cloudflare Tunnel tab label

The connection tab centers “Cloudflare” and “Tunnel” on separate lines. Chromium verified the rendered line positions at 390 and 1440 px and selected the tab by its full accessible name. Both builds, the central type check, the homepage browser and Worker tests, and lint passed locally. Deployment was disabled.

## 2026-11-27 Native Windows installer placement

The Windows tab leads with the PowerShell preview and a download of the repository's script, followed by the WSL 2 instructions. The GitHub release asset list showed no published CLI release with the PowerShell script and Windows x64 runtime. The page identifies that runtime requirement beside the download.

Both builds, the central type check, lint, five browser tests, and three Worker tests passed locally. Checks compared the routed attachment and the offline preview payload with the source file. Deployment was disabled, and installation on Windows was not tested.

## 2026-12-02 mobile-first hero copy

The homepage hero heading, description, and page metadata (`<title>`, meta description, and Open Graph tags) now lead with working on projects anywhere and explain that Mew is designed from the ground up for phones as well as desktops, rather than squeezing a desktop UI or cramping a terminal. The [homepage contract](../features/mew-run-homepage.md#page-composition-and-copy) documents the updated hero copy.

The host build (`npm run build`), central build (`npm --prefix mewlink run build`), central type check (`npm --prefix mewlink run check`), three homepage Worker tests, nine deployment-helper tests, five homepage Chromium tests (across 320, 390, 768, and 1440 px), and lint (`npm run lint`, 0 errors with pre-existing warnings) passed locally. Notice that unrelated uncommitted `notification-host` / `@peculiar/asn1-schema` work in the central checkout caused the full `test:browser` glob to fail on `p2p` tests, whereas the targeted `test/homepage.browser.test.ts` suite passed both locally and against the clean isolated export.

Deployment ran from temporary committed-source exports (`e393f6ce5803d26822f5c2a02ad976a2f1f74712` for parent, `ac73ffe1ba7b19e197a298c73ba5a5796f6ef617` for `mewlink`) overlaid with only the updated homepage and homepage test files so unrelated pending work in both checkouts was excluded. The isolated export passed `check`, `test/homepage.test.ts` (3/3), `test:deploy` (9/9), and `test/homepage.browser.test.ts` (5/5), retained the existing signing-key fingerprint, found no pending D1 migrations, and published Worker version `b02d97e6-ee80-4c1b-b49f-ca2784c01d55`. Live HTTPS and Chromium verification against `https://mew.run/` confirmed HTTP 200 with `public, no-cache, must-revalidate`, the updated title/H1/description, HTTP 200 on all homepage stylesheet/script/image/installer assets, no horizontal overflow at 320, 390, and 1440 px, `https://link.mew.run/` and `https://app.mew.run/demo/` returning 200, and demo revision `90bafb4df9a5f4bc6057fe15f720f57387a3e260`.

