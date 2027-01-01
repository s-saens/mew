---
title: "Terminal and Agent Tabs"
description: "Covers shell and multiplexer selection, terminal sessions and browser requests, AI tabs, runtime setup, prompt drafts, linked replies, server file links, queues, history, and agent tools."
updated: "2026-12-24"
상위파일:
  - "../../.mew/docs/AGENT.md"
  - "MOC.md"
---
In the dock, open a shell with **Terminal** or an AI conversation with **Agents**. For AI tools, complete [runtime installation and authentication](../configuration/agent-runtimes.md) first.

| Task | Where to start | What to check |
| --- | --- | --- |
| Run shell commands | **Terminal** → select a shell from `+` | New tabs start in the current project folder |
| Start a new AI conversation | **Agents** → `+` → choose a runtime | The runtime must be installed and logged in on the server |
| Configure skills, MCP, and default instructions | Book, plug, and gear buttons at the top of the agent panel | [Skills·MCP](../configuration/agent-harness.md) · [Default instructions](project-setup.md#edit-the-shared-guidance-file) |

Click a local HTTP(S) link in terminal output to open the project app in a new tab through your current Mew connection. For CLI sign-in, follow the provider URL and device-code instructions printed by the command. [Project app tabs and provider sign-in](browser.md).

The terminal and tools run by AI operate with the OS account permissions of the Mew server. They do not run shells or files on the browser device. Permission defaults and changes follow [Security and Roles](../operations/security.md).

[Conversations and History](#conversations-and-history) · [Run CLI Commands](#run-cli-commands-in-conversations) · [Conversations Continued in External CLIs](#conversations-continued-in-external-clis) · [Tabs and Layout](#creating-and-arranging-tabs)

## Choose a terminal

Open **Terminal** or select `+` to open a herdr-core (`hc`) tab. If hc is missing, Mew installs it on supported platforms and otherwise opens the system shell. Tabs show only their number and close button until you rename them. Each tab starts in the current project folder. Closing the last tab closes the panel.

Closing the panel or browser leaves the terminal running. Close the tab to end its session. The system shell ends with the Mew server. Named multiplexer sessions can reconnect after a Mew restart while they remain live. A saved tmux tab can still reconnect to a live tmux session. [Terminal contract](../../.mew/docs/features/terminals-agents-automation/tmux-shell-terminals.md).

## Conversations and History

Opening **Agents** (`Alt+L`) in the dock shows your existing sessions as cards. Click `+` and choose a runtime to start a new one. To use another runtime, press the vendor icon left of the model selector in the input field and choose from the runtime list; the same session switches runtimes and the conversation continues, with a line showing which runtime answered from that point. If no runtime is installed yet, install and log in from the same list. Claude Agent, Antigravity, Codex, and others are controlled through ACP chat. Open a regular shell from **Terminal** (`Ctrl+백틱`) in the dock.

In the runtime list, press `1`–`9` to choose the installed runtime at that number. The default order is Codex → Claude Agent → Kimi Code. Drag the handle on the left to reorder the list; the numbers change accordingly, and the order persists in the same browser. You can also focus the handle and use the up and down arrow keys to reorder it.

When the tab bar or input field has focus, use `Ctrl/Cmd+N/T` or `Alt+N` to create a new agent or terminal tab in the same group. `Ctrl/Cmd+Shift+T` reopens tabs in that panel, starting with the most recently closed. Agents resume saved conversations, while terminals open a new session of the same type with the same name and working directory. Closed-tab history is cleared on refresh or project switching. `Ctrl/Cmd+W` closes the current tab, and `Ctrl/Cmd+1…9` and `Ctrl/Cmd+Tab` select and switch tabs. Chrome-reserved shortcuts can only be received after entering fullscreen with the **mew fullscreen button**. See [Shortcut Settings](../configuration/appearance.md#keyboard-shortcut-settings) for detailed conditions.

- Enter a prompt in the ACP input field and send it with the send button or `Ctrl+Enter`. For `@` references, `/` skills, attachments, and input history, see [Input Usage](../../.mew/docs/features/terminals-agents-automation/agent-input-mentions-skills-and-attachments.md).
- Select **Reply** beside a question or answer, write your follow-up, and send it. The sent message shows a short preview of the source. Click or tap the preview to open the original message, including one farther back in the conversation. Reply selection requires a text-bearing message and is unavailable in CLI mode, while editing a queued message, or in a read-only history preview. [Reply details](../../.mew/docs/features/terminals-agents-automation/agent-conversations-queue-and-restoration.md#reply-to-a-message).
- Open the [Drawing Board](../../.mew/docs/features/terminals-agents-automation/agent-drawing-editor.md) from **Add** (`+`) → **Draw a picture** inside the input field or with `Ctrl/Cmd+Alt+D`. Draw shapes and text or paste a screenshot, then select **Save** to retain an SVG record and attach a PNG to the input. Edit the original again from **Drawing History** in the drawing board.
- Hints in terminal and agent input fields consistently use **Enter text**. The same short phrase is used while working, awaiting approval, or with the keyboard locked, and appears as `Enter text` in English, `テキスト入力` in Japanese, or `输入文本` in Chinese according to the interface language.
- Mobile terminal modifier keys appear in a single row **directly above the text input field**. **Home, End, and ^C** join Esc, Tab, Ctrl, Shift, and the arrow keys to fill the horizontal space. Home/End move the terminal cursor to the beginning/end of the line, and ^C requests execution interruption with Ctrl+C. Unsent input is retained.
- You can send the next message while work is in progress. Click a message body in the queue to expand its full contents; bodies longer than 4 lines scroll internally. Edit with the pencil button to the left of the delete X, and reorder with the left handle. Messages run in order after the current turn ends. The queue waits while a regular queued message is being edited. Stop requests both cancellation of the current task and clearing of the regular queue.
- Task bubbles show in-progress, completed, stopped, and failed states, along with elapsed time and task details. The session's `i` shows token usage, API-equivalent costs for supported runtimes, and [Account and Subscription Information](../configuration/agent-runtimes.md#installation-login-and-subscriptions).
- `/clear` starts a new conversation. If work is in progress, it switches to the new conversation after the preceding task finishes, and subsequent queued messages run in the new conversation. The previous conversation remains in history.
- When switching with `/clear`, Codex also unlocks the previous conversation so its history can be opened in other tabs. If switching fails, it preserves the existing conversation and queued messages and stops execution. Send `/clear` again to complete the switch. Tabs opened before this fix must be closed and reopened after work finishes for the new code to take effect.
- Enter a topic or conversation content, such as **agent panel**, in the history search field to find related records. You can also search with spaced wording such as `에이전트 패널` or the English names of major features. Enter a full or partial session ID in the same field. Search runs automatically after input, or immediately with Enter. Review the title, body excerpt, and date, then click a list item to resume it. An empty query shows recent history.
- Search is scoped to the current tab's working directory and lists conversations from every runtime, each marked with its runtime icon. Opening a conversation from another runtime switches the tab to that runtime. It searches saved user questions and agent responses, including external CLI history from Codex and Claude for the tab's current runtime. This is a local search using predefined synonyms and body matches, so it does not infer concepts absent from the conversation. Sessions open in the current tab or another tab cannot be opened again, and sessions cannot be switched while tasks, approvals, or queued messages remain. History listing and loading support varies by runtime; manage TUI history within the official CLI. Supported scope follows the [History Search Contract](../../.mew/docs/development/agent-sessions.md#history-search).
- Closing a panel preserves the session, while the tab's `×` ends it and cancels the tab's scheduled messages after a confirmation. Work continues even if you close the browser, as long as the server is running. The clock in the input row is for [a one-time scheduled message](../../.mew/docs/features/terminals-agents-automation/agent-scheduled-messages.md), while scheduled tasks in the header are [independent recurring tasks](commands.md#scheduled-jobs-dataschedulesjson). A scheduled message holds its place in the queue: messages after it wait for its send time unless you drag them above it. When a subscription usage limit stops work, Mew schedules a continuation for the reset time ahead of the queued messages.

## Edit a file alongside an agent

As the project owner, open an agent tab at the project root. Ask the agent to use `mew-edit` to change a specific passage while you work elsewhere in the same file. Keep the tab connected. If the editor is still saving or you both changed the same passage, the agent needs to reread the saved text before retrying.

Antigravity's **Full access** lets Mew approve every request, including edits. In **Default** mode, check the path in the approval prompt and allow or deny that edit within 50 seconds. **Accept edits** and **Auto** allow workspace edits without this extra prompt. **Plan** blocks edits. Other runtimes still require a supported full-access mode. See the [checked edit contract](../../.mew/docs/development/collaboration.md#checked-agent-edits).

## Edit a document database with an agent

Save the Markdown document and keep the project-root agent tab connected. Name the document, database and columns to change. For example, ask “In `Projects.md`, translate the Description cells of the Projects database into English. Keep the titles unchanged.”

The agent can use `read_database` to inspect the rows and `update_database_cells` to change existing cells. The same [edit permissions](#edit-a-file-alongside-an-agent) apply to each batch. If another editor changes a target cell, the whole batch fails and the agent must reread the rows. External tables and read-only references allow viewing only. The tools do not create or delete rows or columns.

## Run CLI Commands in Conversations

Entering `! ` (`!` followed by one space) at the very beginning of the input field removes those two characters and toggles between regular input and CLI mode. Entering `! ` at the beginning again in CLI mode returns to regular input while preserving the rest of the body and cursor position. With the input field focused, use `Ctrl+Alt+M` to toggle between regular input and CLI mode. Draft content and input focus are preserved. Switching is blocked without terminal permission or while attachment or send processing is in progress.

Click the terminal icon left of the model selector to enable **CLI Command Mode**. It starts off, including when reopening a tab. Press the send button or `Ctrl+Enter` to submit a shell command in the tab’s working directory. Commands wait in the shared queue while an agent or CLI job is active. Mew opens a dedicated hc terminal when the command starts. CLI mode requires agent and terminal permissions and accepts commands without attachments or scheduled messages.

- Queued CLI commands appear with `$` in a monospace font and can be canceled or reordered. To edit one, cancel and resend it. AI messages sent during CLI execution also wait. Commands queued after `/clear` in regular mode run in the new conversation.
- Executed commands appear with `$` in a monospace font. The response area contains an **Open Terminal** button, shown in blue while running, green on successful completion, red on failure, and gray when stopped.
- Open the live terminal to enter keystrokes or stop the running command and queued work. Closing the popup, panel, or browser leaves the job running. Closing the tab stops commands that it started.
- After the command ends, hc removes the terminal. **View Execution History** opens the saved read-only output. Long previews show the most recent 512 Ki characters. **Download Full Output** retrieves the compressed ANSI log (`.log.gz`).
- History is associated with the account, runtime, working directory, and conversation ID and is restored after refresh or reconnection. When the conversation changes through `/clear` or history navigation, only commands from that conversation appear. Commands and output are not sent to AI.

<a id="dictate-a-message"></a>
## Dictate a message

Click the microphone between the clock and Send, then speak. On phones and tablets this closes the on-screen keyboard. Text appears at the cursor as you talk, and you can edit it at any time. When you pause or stop, Mew listens to that part again with a more accurate model and corrects it, which helps most when you speak quietly. Korean numbers spoken with a unit become digits, such as "3시 30분". Passages you have edited stay as they are, and undo brings back the first version. Send becomes Stop while recording; click it or press `Ctrl+Enter` to finish, then send the message yourself.

Speech is recognized on the device running Mew and is never sent to an outside service or saved. The first use downloads a 683 MB speech model to that device; the button shows progress, and you click it again when the download finishes. The 555 MB correction model downloads in the background during your next recording, and corrections begin once it has arrived. Dictation uses about 2 GB of memory and releases it after five idle minutes. Devices with less than 6 GB of memory skip corrections by default and use about 1 GB. Your browser must open Mew over HTTPS or localhost to use a microphone. Dictation is unavailable when Mew runs in Termux.

Speak any language: Mew recognizes which one it is. If you switch languages, pause for about a second first. Text in a language other than your display language starts about half a second later. If words come out in the wrong language, for example in a noisy place, choose yours under **Settings → Language → Voice input**. Speech in any other language may then produce no text. Check English technical terms spoken inside another language, because they are still misheard at times.

**Settings → Speech recognition** changes how the device running Mew recognizes speech, and shows what is downloaded:

- **Correction model**: Cohere Nano is the most accurate for Korean. Qwen3-ASR also corrects Russian, Turkish, and Hindi, but needs more memory. **No correction** keeps the first text.
- **Live recognition runs on**: **CPU only**, or **GPU** to free the CPU and keep up with several speakers at once. The GPU needs Linux or WSL, an NVIDIA GTX 16 series card or newer, and driver 580 or newer. It downloads another 3.8 GB and uses about 4 GB of GPU memory. If the GPU does not work, Mew goes back to the CPU.

## Conversations Continued in External CLIs

After using `resume` to continue the same session in Codex CLI and returning to mew, close the session card with `×`, then click `+` and open the same conversation from **History** to load the latest history. Do this after finishing ongoing work in the external CLI and exiting it. There must also be no active turn or queued messages in mew. The session ID stays the same, elapsed times and work records for the same existing turns are preserved, and conversation content added externally is incorporated. A normal browser refresh may redisplay the in-memory history of a running mew supervisor.

Claude conversations started in Mew appear in `claude --resume` run from the same project folder. For conversations created before this behavior, run `node server/claude-session-visibility.ts --apply` once from the Mew repository; originals are copied to the Mew data folder. Do not write to a conversation from both places at once; add `--fork-session` to continue a copy.

Supervisors started before the restoration code update may survive a server restart. In that case, after work finishes, close the existing agent tab and select the same session from history in a new Codex tab for the new restoration code to take effect. Closing a tab does not delete the original Codex history.

## Creating and Arranging Tabs

The Agents panel shows each session as a card with its runtime icon, title, latest question and answer, and number. Click a card to expand it and show the message input at the bottom of the panel; the speech-bubble button does the same and closes it again. Double-click a card to open its full conversation in a popup. The clock button next to it lists the session's queued and scheduled messages. The agent updates the title with each reply; click the title to set your own, or clear it to hand naming back to the agent. Drag cards to reorder them, and use a card's `×` to end its session. All agent sessions share one panel.

The gray number before each terminal tab's `×` shows its position in that tab row; split terminal panels each count from 1. Use `Ctrl/Cmd+1…9` to open the session or tab with that number in the focused panel.

Click the model input field to expand the runtime's candidates. Search by entering part of a model name or ID, then click an item or select it with the arrow keys and Enter. The selected model is saved with its exact ID; an empty value or **Runtime Default Model** uses the default settings. You can also enter a model ID that is not listed. Changing runtimes clears the previous model and effort selections and loads a new list. If lookup fails, enter an ID manually or select **Retry**. Model input and selection are also locked while saving.

For runtimes that support effort, select **Effort** below the model as well. Codex models group entries for different effort levels into one, and only effort levels supported by the selected model are selectable. The saved value is an exact ID in `모델[노력도]` format. Changing models retains the existing effort if supported, or switches to medium or the first candidate. Other runtimes retain the default effort or separately save the effort provided by ACP. These settings apply to new tabs started from the set, scheduled tasks, feature tasks, and AI Commit.

On desktop, double-click a tab or press `Shift+Enter` while it has focus to maximize or restore both the panel's tab bar and content. The selected tab bar appears at the top at full width, and other panels' tab bars are hidden. The project header and dock remain visible; **Esc** also restores the original layout. Start renaming a tab with **F2** on desktop, or by tapping the title twice on mobile as before.

A new tab is created only after the server verifies the current project root cwd; until then the panel shows progress, so no empty tab without a cwd is created. In the runtime list, you can also focus an item with the keyboard and choose it with Enter or Space. For uninstalled runtimes, use the `설치` button on the right; the gear icon at the far right opens settings.

**Agents** (`Alt+L`) and **Terminal** (`Ctrl+백틱`) in the dock open separate windows. Tab lists are remembered for each current root project. Regular shells appear in Terminal, while ACP chats such as Claude Agent, Antigravity, and Codex appear in Agents. New tabs use the current root project as their cwd.

Move an entire window with its top handle, or drag a tab into a separate area. Dropping a tab onto the tab bar or center of the content of a window of the same type merges them. The entire tab bar accepts drops, including empty space, and a window closes automatically when its last tab is moved. Drag borders to resize; layouts are saved to the account. On mobile, tabs of the same type appear together in one row. A panel's close button closes only that area, and other panels fill the space. Tabs move into remaining panels of the same type, and even the last panel's tabs are preserved so they can be reopened. Closed splits are not restored when reopened. Running sessions are preserved; use the tab's `×` to end a session. Panel rules follow [ADR 0134](../../.mew/docs/history/decisions/0134-mew-dockable-workspace-panels.md), and permissions follow [security.md](../operations/security.md).

- For `/` skills, `@` project, folder, and file mentions, attachments, input history, and height adjustment in ACP chat input, see [Input Usage](../../.mew/docs/features/terminals-agents-automation/agent-input-mentions-skills-and-attachments.md). Find available skills in the Mew, global, and current project groups under **Manage Skills**. For Mew's default documentation skill and runtime-specific source locations and precedence, see [Skill Management](../configuration/agent-harness.md).
- Above each question, the **model · reasoning level · permissions** at submission time are recorded with lines on both sides. They appear for the first question and appear again only when at least one of the three differs from the previous question. These values are saved in the ACP event transcript, so the settings used at the time remain visible after reconnection or session restoration.
- Click `+` in the Agents panel, then select an installed runtime to start a session. **History** in the same popup searches past conversations and opens one as another session. To switch a conversation to another ACP runtime, such as Antigravity or Claude, use the runtime icon in the input field. Use the Terminal panel’s picker to open an hc or system shell tab. Terminal tab names can be changed manually.
- Click an agent response file link to open it in the current Mew editor. Accounts with server file access can also open links outside the project, including files that must be opened through the server file browser. Add `:12` or `#L12` to jump to line 12. Markdown line links open in Plain. Files such as archives open with a download option. Web links open in a new browser tab.
- A tab's **working directory (cwd)** is set to the current project root when opening a new tab and cannot be changed in the UI. To work in another folder, open that folder as a project and create a new tab. Switching projects preserves the paths of tabs already running.
- The ACP channel is `/api/agent/ws?runtime=<id>&tab=<id>&cwd=<absolute-path>&resume=<session-id>`, while the terminal surface prepares its session through `POST /api/agent-runtimes/:id/terminal/:tab` and then attaches to the existing `/api/tmux/ws?session=<server-name>`. In either case, **one tab is one session**. Sessions remain when the panel or browser is closed; only the tab's `×` terminates the ACP supervisor or its terminal. Legacy tmux tabs use the same attachment route.

Installation, authentication, subscriptions, and provider-specific commands follow [Runtime Settings](../configuration/agent-runtimes.md); restoration, queues, and transport formats follow the [Session Contract](../../.mew/docs/development/agent-sessions.md).

## Theme and Connection Status

The terminal's default background, text, cursor, and selection colors follow the mew theme selected in **Settings → Appearance**, and changes apply immediately to open terminals. Colors specified separately by the tmux status bar or programs running inside the terminal follow those programs' theme settings.

Terminal connection and reconnection status, terminal opening failures, agent command lookup and execution errors, and runtime opening errors appear as small translucent notifications above the content. Long errors can be read by scrolling within the notification.
