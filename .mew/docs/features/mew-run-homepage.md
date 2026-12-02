---
title: "Mew.run homepage and Mewlink entry"
description: "Design and delivery contract for the setup-first Mew homepage, including browser and link preview titles, the shared favicon, the native Windows installer download, connection tabs, responsive screenshots, cache revalidation, command copying, themes, and accessibility."
created: "2026-11-11"
updated: "2026-12-02"
---

# Mew.run homepage and Mewlink entry

The [work record](../work/mew-run-homepage.md) records production verification and remaining account and native-device checks. Future application follows the request authorization in the [execution rules](../development/getting-started.md#execution-and-verification).

## Purpose and scope

Give first-time visitors a clear introduction to Mew and a credible way to start. Existing users enter Mewlink through `link.mew.run`. The public homepage is one page, independent of account state. It must communicate the existing product: a browser workspace for documents, code, Git, and AI agents, backed by files on the user's machine.

The homepage does not create a hosted workspace, sell a plan, or advertise an unpublished installer. Use source installation for regular setup. The published curl installer is a release preview while clean-platform acceptance is pending. The [release procedure](../operations/cli-release.md) owns installer status. Use “Source available” consistently with the [license](../../../LICENSE).

The [domain decision](../decisions/0167-homepage-and-mewlink-subdomain.md) owns origin separation and migration. The [remote access contract](../development/remote-access.md) continues to own authentication and P2P behavior.

## Visual direction

Use a neutral canvas and defined surfaces in both themes. Let the product screenshots supply visual detail.

| Element | Design |
| --- | --- |
| Canvas | Cool gray `#f4f5f7` in light mode and dark slate `#13181f` in dark mode |
| Surfaces | A flat header with a divider, compact setup panels, and bordered screenshot frames |
| Typography | Local IBM Plex Sans and Mono, with a bold headline and distinct monospace commands |
| Layout | A 1040 px content limit, a compact introduction, and a gallery that fits narrow screens |

## Page composition and copy

Use lowercase `mew` for the homepage browser title and Open Graph title.

1. **Navigation.** Mew wordmark, Mewlink entry, Get started, and the theme switch. A divider separates navigation from the introduction. The footer links to the source. On narrow screens, retain clear access to Mewlink and getting started without a JavaScript menu.
2. **Hero.** Use the heading “Work on your projects anywhere.” Explain that Mew is designed from the ground up for phones as well as desktops—not a squeezed desktop UI or cramped terminal—keeping files, code, docs, and AI agents comfortable on any screen. Offer Get started for installation and Try demo to open the sample workspace.
3. **Setup guide.** Stack two independent tab groups. The platform group offers five tabs (`Windows`, `Mac`, `Linux`, `Docker`, `Android`) on a single row down to 320 px without horizontal overflow. Windows leads with the native Windows x64 PowerShell one-liner (`/releases/latest/download/install.ps1`) and a download of the repository’s `install.ps1`, followed by Ubuntu WSL 2 setup and the latest `install.sh` curl command. Mac and Linux show their prerequisites and the `/releases/latest/download/install.sh` command. Docker shows the standalone `docker run` command for `ghcr.io/s-saens/mew:latest`, log lookup for the setup link, and a link to the [container deployment guide](../../../docs/deployment/container.md). Android shows the `/releases/latest/download/install-termux.sh` command, verification status, browser limits, and a link to the [Termux guide](../../../docs/guides/getting-started-en.md#termux-on-android). Below the tabs, explain first-owner setup, unified GitHub Releases (with bundled Node.js and no npm or Git requirement), in-app updates from **Menu → Updates**, and the source installation route. The connection group offers Mewlink, Tailscale, and Cloudflare Tunnel. Explain the distinction between Mewlink registration and local login, and include Tailscale's same-tailnet, actual-port, HTTPS, WSL, and mobile requirements. The [installation and remote access guide](../../../docs/guides/getting-started-en.md#remote-access) owns the full procedures and the [release procedure](../operations/cli-release.md) owns availability. Copy controls apply to published commands. Preserve `#start` and `#mewlink` as direct links.
4. **Workspace gallery.** Show the tracked desktop workspace, mobile document, and mobile agent captures from the [screenshot tour](../../../docs/guides/overview.md) within one lightly tinted frame. At viewport widths of 1000 px and above, place the large desktop capture beside the two smaller, equally sized mobile captures. On narrower screens, use the full inner width for the desktop capture, then center the two mobile captures side by side below it. Give each figure a caption and each image descriptive alt text and intrinsic dimensions. Preserve the captures' natural aspect ratios.
5. **Workflow.** Explain document editing beside code, terminals and AI agents, and Git review in one short paragraph each.
6. **Footer.** Include documentation, source, license, and Mewlink links.

Use English homepage copy initially, matching the public README. Keep UI text separate from operational configuration.

## Interaction and destinations

| Action | Destination |
| --- | --- |
| Get started | `#start` |
| Full installation guide | `https://github.com/s-saens/mew/blob/main/docs/guides/getting-started-en.md` |
| Source | `https://github.com/s-saens/mew` |
| Try demo | `https://link.mew.run/demo` |
| Open Mewlink | `https://link.mew.run/` |
| Documentation | `https://github.com/s-saens/mew/tree/main/docs` |

The homepage serves the same content to everyone. Its requests cover the page and public assets. Standard links and selectable commands work with JavaScript disabled. The page follows the device theme initially. The header switch stores the visitor's choice in the browser.

A local script shows the selected setup panel, handles arrow keys, Home and End, and copies each command as written. Each copy icon has a descriptive accessible name. The page announces the copy result. All setup instructions and gallery figures remain visible with JavaScript disabled.

Homepage HTML, CSS, and script responses require cache revalidation. Revision-specific CSS and script URLs identify the current markup, while older aliases continue to resolve to the maintained assets. Styles support both the previous carousel markup and the current gallery so cached HTML keeps images within the viewport and presents the setup guide first. The local script also restores that document order for keyboard navigation when an older page is loaded. See [ADR 0216](../decisions/0216-homepage-local-controls.md).

## Responsive and accessibility requirements

Arrange the introduction, setup controls, and screenshot gallery for narrow screens first. Check 320px and 390px viewports for clipped content and horizontal page overflow. Keep primary touch targets at least 44px. At wider widths, cap the line length of supporting text and keep the mobile figures centered.

Provide a skip link, semantic landmarks, one H1, sequential headings, descriptive link text, visible keyboard focus, and sufficient contrast. Keep browser zoom available and provide intrinsic image dimensions and font fallbacks.

The navigation logo and browser tab use the [workspace icon](../development/ui-recovery-feedback.md#installable-web-app-and-startup-guidance) in its original colors in both themes. The two tab groups stack on all widths. All tabs in each group fit a 320 px viewport, and commands wrap within their own blocks.

Center the Cloudflare Tunnel tab label on two lines, with one word per line. Its accessible name is “Cloudflare Tunnel.”

## Delivery and project ownership

Retain the existing Mewlink Workers + Static Assets deployment, D1 database, and per-device Durable Objects. Serve a distinct static homepage entry at the apex; keep the central frontend and P2P runtime independent. This avoids introducing another hosting project merely to serve one page.

The private `mewlink/` Git repository owns homepage source, packaged public assets, and Worker routing. The public parent repository owns host integration and these canonical documents. Version changes in each repository separately. Do not include existing notification or other unrelated edits in task commits.

The static page lives in `mewlink/public/homepage/index.html` and `styles.css`. The local `controls.js` handles theme selection, guide tabs, and command copying. `mewlink/src/homepage.ts` selects the exact homepage and asset routes before legacy redirects. `mewlink/scripts/homepage-assets.mjs` copies the tracked `split.png`, `mobile.png`, and `mobile-agent.png` files from `docs/assets/screenshots/` and the IBM Plex Mono font into the central build. It also packages the root `install.ps1` as an attachment on the homepage origin. The standalone preview embeds the same script for offline download. The launcher build provides Sans fonts, the favicon, and font licenses.

The parent `.mew/project-actions.json` exposes **Build Mew workspace**, **Build homepage and Mewlink**, and **Publish homepage and Mewlink**. The central build emits `mewlink/dist/homepage-preview.html` as a downloadable single-file preview with inline controls, styles, screenshots, fonts, and font license. It opens without an asset server and uses the published navigation destinations. `.mew/project-pipelines.json` saves the operator's **Publish Mew.run and Mewlink** flow with the live destination URL. The deploy script includes its own builds.

Configure Mew build/deploy actions only against existing scripts. A configured action alone does not execute deployment. Deploy on or an explicit request authorizes the task’s documented deployment under the [execution rules](../development/getting-started.md#execution-and-verification). Follow the [central deployment procedure](../operations/remote-central.md) for domain changes.

## Acceptance criteria

- Apex GET returns the homepage, HEAD returns matching metadata without a body, and central cookies do not change its content.
- Homepage resources load independently; no account API or dashboard bundle is requested.
- New Mewlink root shows login when signed out, redirects signed-in owners to `/{username}`, and shows username setup when needed.
- Owner dashboards remain private; another account receives 404. Public device links still begin without central login.
- Existing device, share, dashboard, registration, OAuth, and signaling paths retain the compatibility defined by the domain decision.
- Existing registration origins, signing keys, immutable identities, D1 bindings, and Durable Object namespaces remain intact.
- Native iOS origin validation and saved links follow the new canonical entry; physical-device validation remains an explicit release gate.
- Browser checks cover desktop and mobile layout, theme switching and persistence, keyboard access, exact clipboard text from icon buttons, guide placement, gallery layout and image loading with and without JavaScript, links, and absent management requests. Include cached carousel markup paired with the current assets. Worker tests cover host routing, cache revalidation, and migration.
- Required parent build, applicable central build/type/tests/lint, and documentation checks pass, or actual blockers are recorded.
