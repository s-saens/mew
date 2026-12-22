---
title: "Collaborative Editing, Comments, and Guest Sharing"
description: "Using documents, memos and comments across owner devices and publishing files or folders for public viewing or editing."
updated: "2026-12-18"
상위파일:
  - "../../.mew/docs/_docs.md"
  - "MOC.md"
---
Sign in on each device to continue editing, or publish a link so others can read or edit your work.

[Collaborative Editing](#collaborative-editing-and-participants) · [Shared Notes](#shared-memo) · [Active Sessions](#active-mew-sessions) · [Comments](#comments-and-replies) · [Public Links](#public-file-and-folder-links) · [Guest Sharing](#guest-sharing)

## Before Working Together

Sign in with the owner account on each device. Open the same project and file to see changes across browsers. For remote access, see the [installation guide](getting-started-en.md#remote-access).

## Collaborative Editing and Participants

Mew synchronizes Markdown and plain text between the owner's editors. Terminal and agent changes to a Markdown file also appear in its open editors. Public readers cannot join an editing session. [Synchronization contract](../../.mew/docs/development/collaboration.md).

## Shared memo

Open the **Notes Panel** using the **Notes** icon in the left dock on desktop or bottom dock on mobile, or with `Ctrl+M` or `Cmd+M`. The icon appears by default when you are logged in and have collaboration permission; you can hide or show it under **Settings → Dock**. On desktop, clicking the dock icon again closes notes if they have focus, or switches to notes if another panel has focus. On mobile, it brings notes to the front, and your content remains when you switch to another dock item. If notes are already open and focus is outside them, the shortcut moves focus to the notes body; if focus is inside notes, it closes them. You can change the key combination in shortcut settings.

Opening notes or changing the view mode does not automatically focus the input. On mobile, tap the body directly to open the keyboard. A Markdown input appears below the title, participant color dots, and close button. Use the eye (Hotview) and code brackets (Plain) buttons to the right of the title to switch between rendered view and source editing. The selected view persists when closing and reopening notes and when switching projects. On desktop, move the panel with the docking handle to the left of the title and resize it by dragging its boundary with another panel. Double-click the title tab to maximize it, and press Esc to restore it. Panel layout and open state are saved per project, but note contents are shared across the entire server. Separate popup repositioning and edge resizing are not provided. On mobile, notes use the same screen as other work panels and close with Esc, Back, or the close button. Closing the software keyboard also hides the mobile auxiliary keys.

The first **Shared** tab contains the existing server-wide notes. This tab cannot be deleted. Click the **+** tab to create a private memo for your account; the new tab opens immediately. Private memos are visible only to your account and are also available in other browsers signed in to that account. Click a private tab's **×** and confirm to permanently delete it and its contents. Cancel keeps it; deleting the selected tab returns to Shared. The tab strip matches agent and terminal tabs and scrolls when space is limited.

Both shared and private memos save automatically on the server and remain across project changes, panel closes, reloads, and server restarts. Visited tabs keep pending edits and undo history while switching tabs. Changes to the tab list appear in other visible windows within five seconds. Color dots on the selected tab show the accounts viewing that memo; multiple windows of one account count as one. Notes require a login and collaboration permission. While connecting, editing is temporarily blocked and a loading indicator appears. Unsent changes in the current page merge on reconnection, including while another memo tab is selected.

## Active mew Sessions

After logging in, open the **system resources** popup from the resource gauges in the header. The **Active sessions** section shows the total session count and the list of connected sessions; **History** opens connection history. The popup requires system resource permission. Each entry shows the browser, device, current project and file, and connection time. The tab you are using is labeled **Current Session**, and tabs behind other screens are labeled **Background**.

The session total counts sessions per browser tab or window. If one person opens two tabs, the count is 2; it also includes other devices signed in as the owner.

The list updates automatically as sessions connect and disconnect. If no list is available yet or the connection is lost, the header shows 1 and the open dialog shows a connecting status. If the list received from the server is empty, it shows 0. This button and list are not exposed to guests.

**Running agents: N** on a session is the number of working agent tabs connected in that browser's current project. Idle tabs and regular terminals are excluded; CLI commands running in agent tabs count as work. The count updates immediately when work status changes and is reported again every 30 seconds. The label is hidden when the count is zero, comes from an older client, or has not been updated for more than 90 seconds.

If the same agent is viewed in multiple browsers, it may appear in each session, so do not add the counts together. This is not the total number of tasks that continue running on the server independently of browser connections. The previous JS memory display, measurement, and transmission were removed in response to the request to show work status. Do not reintroduce them unless the user requests it.

### Connection History by Date

In the same window's **History** tab, select a date and narrow the range with **Person**, **Start**, and **End**. Click a bar in the hourly graph to select only that hour, and use **Full Day** to reset it. Dates and times use your browser's time zone shown on the screen. Connections that cross midnight are also shown as segments within the selected date.

The top shows connection count, people count, and total observed time, with a per-person device timeline below. Purple indicates an active screen and gray indicates background activity. Expand **Detailed History** to see times, projects/files, and observed agent counts. Observed time comes from per-tab connection records, so simultaneous connections by the same person overlap. The hourly graph shows the number of tabs that connected during that hour, not working hours or peak concurrent connections. Today's history updates every 30 seconds, and you can fetch it immediately with **Refresh**.

**Download Excel** saves the selected date, person, and time range as `.xlsx`. Excel timestamps use UTC, as indicated in the column names. Project and file locations you do not have permission to access are hidden both on screen and in Excel. Records are stored in the server DB from the time the feature is applied and persist after server restarts. Past connections that were not collected are not reconstructed. The timeline draws up to 100 tabs per person, but the detailed list and download include all segments in the query range. If a query exceeds 50,000 segments, narrow the time or person filter.

## Comments and Replies

1. Select the passage you want to comment on in the document and press `Ctrl+Shift+C` (`Cmd+Shift+C` on macOS). On mobile, select the passage and tap the comment icon in the keyboard auxiliary bar. This shortcut does not open the composer if no text is selected.
2. Write in the input below the quoted passage and send with the submit icon or Enter. Shift+Enter inserts a line break.
3. Click a highlight in the body or select a thread from the editor's **Comment List**. Send replies using the input below the thread. The list also includes comments whose highlights can no longer be found because the source text changed.
4. You can edit and delete comments, including older threads on the document.

If you choose **Add Comment** from the body context menu without a selection, the corresponding Hotview paragraph or Plain/code line is selected automatically. See the [body context menu](editor.md#body-context-menu).

If sending a new comment, reply, or edit fails, the error and entered content remain so you can send it again. The number above the comment list is the thread count for the current file. Close the popup with the close icon, Esc, or Back.

Comments are managed separately rather than inserted as text in the body. They are available for Markdown in Hotview and Plain, and for code and text, and require login and collaboration feature permission. Viewing the list requires file viewing permission; adding, editing, and deleting also require file modification permission. Comments on read-only or archived files can only be viewed. Comments cannot be started by guests, on media, diffs, files outside projects, or anchor previews, or while a file is being revalidated. You can change the default comment shortcut in [Settings](../configuration/appearance.md).

## Public file and folder links

1. As the owner, right-click a file or folder in the explorer and choose **Publishing**. On touch screens, long-press the item.
2. The entry turns into three icons: crossed-out eye (private), eye (allow viewing) and pencil (allow editing). Choose one.
3. Choose **Copy public link** and send the address. Anyone with it can open the page. The row shows the current address; select the pencil next to it to type your own name, then press Enter.
   For a folder or a page with subpages, turn on **Apply to all nested items** to give every nested item the same setting. Nested items then follow the parent and lose their own settings.
4. To stop access, open **Publishing** again and choose the crossed-out eye. The address then shows a 404 page.

The address is your Mew address followed by an 8-character code, for example `https://mew.example.com/aZ3kP9qx`. Through Mewlink, it follows the device address: `https://link.mew.run/saens/win/aZ3kP9qx`. A custom name such as `tasks` or `작업-목록` replaces the code: use 2–64 lowercase letters, digits, Korean or single hyphens. Names made only of digits, reserved words such as `api` or `share`, and names already in use are refused. Leave the field empty to go back to the code. Renaming breaks the old link. On an editable page, a custom name is easier to guess than the code, so anyone who guesses it can edit.

Switching between viewing and editing keeps the address. Making an item private and publishing it again gives it a new code, so copies of the old code stop working; a custom name stays.

The page shows only the document and its images, without panels, dock or menus. Publishing a page with subpages, or its folder, also publishes those subpages. With editing allowed, visitors can change the text of existing documents. Inline AI, the full database view, uploads and new files are unavailable. Older `/share/...` links keep working for viewing.

Visitors see saved text changes and edits to embedded Mew databases without reloading the page. When they return to a hidden tab, the page catches up. If a visitor is editing, the page keeps their draft and checks for conflicts when saving.

Before publishing, review every embedded database. Anyone with the page address can read the rows and columns in the snapshot, even if the current view hides some of them. Visitors cannot change the database, even on an editable page. Embedding a database does not publish its linked row pages.

Secret files, server data, symbolic links, and paths outside the publication remain unavailable.

Links work at the localhost or custom-domain address used to copy them, subject to that address being reachable by the visitor. Through Mewlink, the link uses the public device address. The host must remain online, and both the host app and central Mewlink launcher must have the sharing update applied. See the [connection contract](../../.mew/docs/development/remote-access.md#public-file-and-folder-links) for application and verification boundaries.

## Guest Sharing

The workspace requires owner login. For access without an account, use a [public link](#public-file-and-folder-links). Each request checks the scope of the published file or folder. [Guest boundaries](../operations/security.md#guest-boundaries).
