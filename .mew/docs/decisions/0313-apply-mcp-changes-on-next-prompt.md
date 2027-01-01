---
title: "0313 — Apply MCP changes with the next prompt"
description: "Reloads an open conversation before its next prompt when the project's Mew MCP connections changed, instead of waiting for a manual apply or a new conversation."
created: "2027-01-02"
status: accepted
---

## Context

Mew MCP connections are meant to work in every runtime after one setup, but a conversation kept the connections it started with. An owner connected Supabase while a Claude conversation was open and asked it to continue. The MCP window showed the connection as ready. The conversation had no Mew tools, so the agent tried the claude.ai Supabase connector, which had no sign-in, and reported that Supabase was not connected.

## Decision

- Before each prompt, compare the connections selected for the project with those the conversation loaded. If they differ, restart the adapter and reload the conversation with the current ones.
- Reuse the restart from [ADR 0252](0252-idle-adapter-hibernation.md), which already keeps the conversation, queue, and controls.
- Tell the agent once which Mew connections are now loaded.
- Do not restart while background tasks run. The first prompt after they finish applies the change.
- Continue in a new provider session when the conversation has never received a prompt, because providers cannot load an empty one.

## Alternatives

- **Keep the manual apply button as the only way.** It is visible only in the MCP window, and the failure appears in the conversation.
- **Reload as soon as a connection changes.** It could interrupt work and would restart conversations that nobody is using.
- **Load through the running adapter.** Adapters differ in whether a second load replaces MCP servers.

## Consequences

The first message after a change waits for the runtime to restart. If the reload fails, that message reports the error and the next one retries. Supervisors started before this change keep the old behavior until they restart.
