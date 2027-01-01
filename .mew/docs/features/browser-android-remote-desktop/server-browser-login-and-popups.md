---
id: "mew-remote-browser"
parent: "mew-remote"
title: "Project app tabs and provider sign-in"
status: "implemented"
created: "2026-09-18"
updated: "2027-01-01"
description: "Scopes /p:PORT shortcuts, automatic return to the app after login, command-linked apps in new tabs, direct and Mewlink transport, and user-browser provider sign-in."
---

## Project app tabs and provider sign-in

Owners with terminal access can open a running HTTP app by adding `/p:4321` to the Mew address. If the owner is signed out, Mew shows the login screen and opens the requested app in the same tab after sign-in. The port can come from any running app on the host's localhost interface. Mew blocks its own ports. The shortcut grants no public access. Mewlink requires a compatible device launcher.

Users open local app links from a project's command menu, execution results, or terminal. The app runs on the Mew host and renders in a new tab on the connecting device. The same action works with direct access, a tunnel exposing one Mew port, or Mewlink. [User guide](../../../../docs/guides/browser.md) and [transport and session contract](../../development/app-preview.md).

Provider authorization uses the owner's browser and the sign-in method supported by the provider. The previous host Chrome panel, login video, and terminal browser helper were retired in [ADR 0230](../../decisions/0230-project-app-tabs.md). [Provider sign-in jobs](../../development/login-desktop.md).
