---
title: "Open project apps in a new tab"
description: "How to open a running app by port or command link, use a tunnel or Mewlink, and handle localhost OAuth callbacks."
created: "2026-09-04"
updated: "2027-01-01"
---

<a id="open-host-localhost-apps"></a>
<a id="find-running-localhost-apps"></a>
<a id="browse-with-host-chrome"></a>

## Open a running project

If you know the port, append `/p:4321` to your Mew address. For example, `https://mew.example/p:4321` opens `http://localhost:4321/` on the Mew host. Replace `4321` with your app's HTTP port. You can bookmark a specific page such as `/p:4321/docs`.

If you're signed out, Mew shows the login screen. After you sign in, the requested page opens automatically in the same tab. You need terminal access. Signing out ends access to the app.

The app runs directly on your Mew address, so it looks and works as it does on `localhost`. Its scripts can also operate Mew, including the terminal. Use `/p:` only for apps you trust. When a link on another website leads to one of these addresses, Mew asks before opening the app. Service workers don't run there.

On Mewlink, append the shortcut to the device address. If the launcher doesn't support the shortcut, use **Found servers**.

Open the project's **▶ Command Button**. Under **Found servers**, select the address printed by the running command. For example, if the command prints `http://localhost:5173`, the app opens in a new browser tab on your device. You can also open a configured result from **Build**, **Deploy**, or **Results & release**, or click a local app link in the terminal. [Command buttons and results](commands.md).

Use the same action whether you connected directly, through a tunnel to Mew's port, or through Mewlink. Mew carries the requests to the running app on its host. Leave the development server running while you use the tab. These links open the app in an isolated frame that can't operate Mew. If an app doesn't work there, such as an editor that reads its own embedded pages, open it with `/p:`. If the preview expires, open it again from the workspace. External result links open directly on their own websites.

## Login screen

Agent, GitHub, and MCP sign-in use their provider's approval page in your browser. Follow the method shown in Mew. Some providers ask you to enter a device code, return an authorization code, or paste a callback address. A project that sends its own OAuth callback to `localhost` needs a callback that the viewing browser can reach. Opening a project preview does not move your device's localhost to the Mew host. [Agent sign-in methods](../configuration/agent-runtimes.md#model-and-permission-defaults-and-runtime-selection).
