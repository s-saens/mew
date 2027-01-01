---
title: "Open project apps in a new tab"
description: "How to open a running app by port or command link, give each app its own address, use a tunnel or Mewlink, and handle localhost OAuth callbacks."
created: "2026-09-04"
updated: "2027-01-01"
---

<a id="open-host-localhost-apps"></a>
<a id="find-running-localhost-apps"></a>
<a id="browse-with-host-chrome"></a>

## Open a running project

If you know the port, append `/p:4321` to your Mew address. For example, `https://mew.example/p:4321` opens `http://localhost:4321/` on the Mew host. Replace `4321` with your app's HTTP port. You can bookmark a specific page such as `/p:4321/docs`.

If you're signed out, Mew shows the login screen. After you sign in, the requested page opens automatically in the same tab. You need terminal access. Signing out ends access to the app.

On Mewlink, append the shortcut to the device address. If the launcher doesn't support the shortcut, use **Found servers**.

Open the project's **▶ Command Button**. Under **Found servers**, select the address printed by the running command. For example, if the command prints `http://localhost:5173`, the app opens in a new browser tab on your device. You can also open a configured result from **Build**, **Deploy**, or **Results & release**, or click a local app link in the terminal. [Command buttons and results](commands.md).

Use the same action whether you connected directly, through a tunnel to Mew's port, or through Mewlink. Mew carries the requests to the running app on its host. Leave the development server running while you use the tab. If the preview expires, open it again from the workspace. External result links open directly on their own websites.

## Give each app its own address

By default, a direct or tunneled connection opens the app in an isolated frame under your Mew address. Some apps fail there, such as an editor that reads its own embedded pages. If you control a domain, give each port its own address. The app then runs as it does on `localhost`, with working embedded pages, storage and service workers.

1. Point `*.example.com` at the tunnel or HTTPS proxy that serves Mew. The proxy must keep the original `Host` header and support WebSocket.
2. Add `MEW_PREVIEW_ORIGIN=https://p{port}.example.com` to the [server configuration](../configuration/environment.md#server-settings), keeping `{port}` as written, and restart Mew.
3. Open `/p:4321` on your Mew address as before. Mew checks your login, then moves the tab to `https://p4321.example.com`.

With Cloudflare Tunnel, add a published application route for `*.example.com` that uses the same service as your Mew route. Place it below the routes for specific hostnames. In **DNS Records**, check for a proxied `CNAME` named `*` with the same target as your Mew record, and add it if it's missing. Cloudflare's default certificate covers one subdomain level, so use `p{port}.example.com` rather than `p{port}.mew.example.com`.

Every app address requires your Mew login. If the login has ended, opening the address again takes you to the Mew login screen and back. On a browser that hasn't opened the app yet, start from `/p:4321`. An app that calls another port through a fixed `http://localhost:3000` address still looks for it on the viewing device. Apps on these addresses can set cookies for the parent domain, so use a separate domain if you run apps you don't trust. Mewlink uses its own app addresses and ignores this setting.

## Login screen

Agent, GitHub, and MCP sign-in use their provider's approval page in your browser. Follow the method shown in Mew. Some providers ask you to enter a device code, return an authorization code, or paste a callback address. A project that sends its own OAuth callback to `localhost` needs a callback that the viewing browser can reach. Opening a project preview does not move your device's localhost to the Mew host. [Agent sign-in methods](../configuration/agent-runtimes.md#model-and-permission-defaults-and-runtime-selection).
