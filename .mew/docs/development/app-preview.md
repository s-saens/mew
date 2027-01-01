---
title: "Project apps in browser tabs"
description: "How /p:PORT runs a host-loopback app directly on the Mew origin, how command links open apps in an isolated frame or through Mewlink, and how login, authorization, WebSockets, and OAuth limitations apply."
created: "2026-12-01"
updated: "2027-01-01"
---

## From the workspace to the app

Found servers in the command menu, configured web results, and explicit clicks on terminal loopback links use the same tab opener. The user gesture opens a new browser tab without an opener. An external result URL opens on its own site. A local HTTP(S) URL opens on the Mew host, preserving its path, query, and fragment. Command-output discovery skips addresses containing credentials, query strings, or fragments. Selecting a link requires an already running app. [Command guide](../../../docs/guides/commands.md).

## Direct and tunneled connections

`GET /p:4321` opens `http://localhost:4321/` in the current tab. The shortcut accepts decimal ports 1–65535 without leading zeros. It preserves the app path, query and fragment, including parameters named `url` or `handoff`. [User guide](../../../docs/guides/browser.md) · [ADR 0309](../decisions/0309-port-shortcuts.md).

### Shortcut pages

The app is the top-level page under `/p:4321/`, without a frame or sandbox. It shares Mew's browser origin, so its scripts hold the signed-in owner's authority over Mew. [ADR 0310](../decisions/0310-shortcut-apps-on-mew-origin.md) records this choice. The source rewriting and client runtime described below map the app's root to the prefix and report the localhost address to app code.

- **Authorization:** Every request passes the launch checks with the Mew login cookie. Writes also need an `Origin` that matches `Host`. Requests from one login share a session per app, which holds the app's cookies until the login ends or the host restarts. The page contains that session's token for WebSockets and cookie updates. The token works only together with the login that opened the page, and WebSockets follow the same `Origin` rule.
- **Missed addresses:** An address built at run time can lack the prefix, such as an image in a `srcdoc` frame. When the referring page is a shortcut, the host answers 307 to the same path under that prefix. Shortcut pages therefore use the `same-origin` referrer policy, and the sign-in screen sends no referrer.
- **Storage:** `localStorage` and `sessionStorage` keys carry a prefix for the app's origin. `clear()` affects only that app. IndexedDB is shared with Mew. The host refuses service worker scripts, because a worker would stay active for the next app on the same port.
- **Links from other sites:** A request that the browser marks as `cross-site` or `same-site` receives a confirmation page, before sign-in if the owner is signed out. The app is contacted only after the owner follows its link. Browsers don't mark links opened from another program, such as a messenger, so those open without confirmation. An OAuth callback from a provider shows this page too. Other sites cannot frame the app.

### Login

For HTML navigation to a shortcut or a command link, the host serves the [workspace login screen](browser-startup.md#runtime-authentication-and-storage-scope) at the requested URL when the owner needs to sign in or change a temporary password. Once the owner completes authentication, the browser reloads that URL. App fragments remain available to the app. For direct Mewlink sign-in, the tab saves the path, query and fragment in session storage before leaving for the central page. On return it consumes the saved value once and accepts only a same-origin preview entry. Without tab storage, the central flow returns to the workspace.

Non-HTML requests still receive HTTP 403 when signed out. Denied terminal access, protected ports, expired preview resources and invalid handoff tickets also retain their error responses.

### Isolated frame for command links

The workspace opens `/__mew_app?url=…` on its current origin. The host validates the Mew login, terminal access, target scheme, loopback address, and port. It refuses the Mew listener and protected ports. A random session token identifies one upstream origin. The host connects to that origin on behalf of the tab, including same-origin WebSocket upgrades. A tunnel that already carries Mew HTTP and WebSocket traffic can carry these requests on the same port.

For native iOS direct connections, the authenticated URLSession can request a single-use link for the selected app. The system browser redeems it within 60 seconds and receives the same isolated frame. The handoff carries no Mew login cookie. [iOS direct connection](ios-client.md#direct-connection-flow).

The tab embeds the app in a sandbox with an opaque origin. The host rewrites local document, asset and module URLs, including computed dynamic imports used by Vite hot updates, and a client runtime maps common navigation, history, storage, and network calls to the app session. App cookies use a session-specific jar. The app cannot read the workspace document or its cookies. Browser rendering, layout, and input run on the viewing device. The opaque origin also separates the app from its own child frames, so an app that scripts them must use its shortcut. The compatibility layer supports common development apps. Sites that require their original browser origin, service workers, or a particular cross-origin authentication flow can behave differently.

## Mewlink

The shared launcher router selects the connection page for `/<owner>/<device>/p:4321`. When a launcher forwards the device path as `sharePath`, the installed app recognizes the shortcut before public page routing and opens it through the workspace login check. The path carries no query or fragment. An explicit `previewTarget` takes precedence. The central launcher must admit the device URL, pass the target or path and supply the preview domain. Its source and rollout are separate from the host.

The click opens the public device URL with the path `/<owner>/<device>/__mew_app`. The target URL travels in the fragment. The device launcher connects to the selected host and the installed UI requests an app session. A dedicated preview origin runs the app and its service worker. When HTML, CSS or module source contains an absolute address on the selected app origin, Mew maps that asset to the corresponding path on the preview origin. Large or partial stylesheet and script responses are streamed unchanged. HTTP requests and WebSocket traffic return to the same host through the scoped device connection. Keeping the app on a separate origin protects the workspace and central account session. The Mewlink operator configures the preview domain, wildcard DNS, routing, and TLS. Opening an app requires no additional setup from the workspace user. [Remote transport](remote-access.md).

## Authentication and compatibility

A preview session is bound to one loopback origin and its owning Mew session. The host checks continuing access on requests and upgrades. Expiration, logout, and revocation end access. The upstream gets its app cookies. Mew credentials stay on the Mew side.

An external identity provider that redirects a browser to a literal `http://localhost:PORT/callback` sends the browser to its own device. A project-app tab does not forward that independent navigation to the Mew host. The application needs a callback reachable from the viewing browser or a provider-supported device or manual-code flow. External CAPTCHA, passkeys, pop-ups, and sign-in depend on the site's origin and embedding policies. Mew's own [provider sign-in](login-desktop.md) opens the provider in the user's browser.

The [decision](../decisions/0230-project-app-tabs.md) records the removal of the host browser. The former [Mew Port contract](port-preview.md) documents the retired listener picker and shutdown controls.
