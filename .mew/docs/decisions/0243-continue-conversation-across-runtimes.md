---
title: "Continue a tab's conversation across agent runtimes"
description: "Defines how switching runtime in a tab keeps the conversation on screen, copies the previous transcript into the new session, hands it to the new agent with the first question, and survives replay; supersedes the per-runtime resume behavior of ADR 0242. ADR 0258 extends History to every runtime."
status: "accepted"
---

[ADR 0242](0242-agent-tabs-open-default-runtime.md) let the composer switch a tab's runtime, but each runtime kept its own conversation: the screen reloaded and the earlier exchange disappeared. The user expects one conversation per tab, whichever runtime answers.

Switching to a different runtime opens a new session and takes over the previous one:

- The browser keeps the session view mounted and passes `continue=<runtime>:<sessionId>` when it connects. The tab keeps that value until the new session has its own ID.
- The new host copies the conversation events of that transcript into its own, marked `carried`, and records the source runtime in their settings.
- The first question of the new session includes the conversation text (last 40,000 characters) in the `mew-context` block, which replay already strips.
- Replay reconciliation keeps everything up to the last carried event, because the runtime's own history never contains it.
- The settings divider above a question names the runtime with its icon, and appears when the runtime, model, effort, or permission changes.

Alternatives:

- Resume the target runtime's earlier session and merge histories: the agent would miss the turns made elsewhere, and merging two logs needs ordering rules.
- Keep a runtime-independent conversation store and make sessions disposable: cleaner, but replaces the session, history, and restore model.

Impact: switching back no longer resumes that runtime's old session; it continues from the current conversation. Only text is handed over, not tool results or attachments, and very long conversations are truncated. Records written by local CLI commands stay with the session that ran them. Changing only the agent set within one runtime behaves as before.

[ADR 0258](0258-history-across-runtimes.md) extends this to History: the list covers every runtime, and opening another runtime's session switches the tab to it.
