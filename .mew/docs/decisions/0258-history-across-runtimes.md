---
title: "0258: List and open History sessions across runtimes"
description: "History lists and searches Mew transcripts from every runtime in the project, marks each row with its runtime, previews it from that runtime, shows only the latest runtime's session for same-project continuations, and opens another runtime's session in that runtime. Extends ADR 0243 and narrows ADR 0084's runtime scope."
status: accepted
extendedBy:
  - 0291-agent-session-grid.md
created: "2026-12-17"
updated: "2026-12-27"
---

[ADR 0291](0291-agent-session-grid.md) opens a selected History session as its own session card instead of switching the current tab. As of 2026-12-27, same-project runtime-switch continuations record a link in `session_continuations` and History hides superseded sessions so only the latest runtime's session appears.

## Context

[ADR 0243](0243-continue-conversation-across-runtimes.md) made a tab's conversation continue when its runtime changes, but History still followed [ADR 0084](0084-agent-history-search.md): the list and search covered only the connected runtime and cwd. A conversation started in Claude disappeared from History in a Codex tab, so conversations still felt tied to a runtime.

## Decision

- Mew transcript listing and search cover every runtime in the project cwd. Each result carries `runtime`, the runtime that owns the session, and the row shows that runtime's icon.
- `preview_session` accepts an optional known ACP `runtime`; History rows preview from their owning runtime.
- Selecting a session from another runtime does not send `load_session`. The tab closes its session, switches to the owning runtime with that session as its resume pointer, and reconnects. The picked preview stays on screen until the new connection's history arrives. Same-runtime selection keeps the existing `load_session` path.
- Provider session lists and external Codex/Claude CLI record search remain limited to the connected runtime.

## Alternatives

- Runtime-independent conversation store with disposable sessions: rejected again for the reasons in ADR 0243; this change only removes the runtime filter on display and routes selection.
- Load another runtime's session into the current runtime through the ADR 0243 carry-over: rejected, because the owning runtime can resume the full session with tool context, while carry-over passes only text.
- Index every runtime's external CLI records on each search: deferred; it reads more disk records per search and was not requested.

## Consequences

History shows the same list in every tab of a project. After a runtime switch under ADR 0243, both the earlier session and the continued session appear. Opening another runtime's session changes the tab's runtime, like the composer selector. Sessions created only in an external CLI of a runtime other than the connected one are not found until a tab connects with that runtime.
