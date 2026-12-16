---
title: "Display-form supervisor history"
description: "Once the SQLite transcript holds an event, the agent supervisor replaces its in-memory copy with the display projection, keeping raw tool input and output only on disk. Partially supersedes the conversation-storage rule that supervisor memory retains originals; records measurements, safety conditions, and limits."
created: "2026-12-16"
updated: "2026-12-16"
status: adopted
---

## Background

Each agent tab's supervisor kept every event of the current conversation as received, including raw tool input and output, for the life of the session. Every in-memory reader (history pages, detail expansion, legacy replay, reply context, queue boundaries) either projects events with `agentDisplayEvent` or reads only message and type fields. The raw bodies were used only to write the SQLite transcript.

In the author's transcript database, the six largest conversations held 19–59 MB of event JSON each, and the display projection of the same events was 0.2–9.1 MB (59.4 MB to 2.6 MB for the largest). JavaScript objects for that JSON take more memory than the JSON text.

## Decision

After each successful transcript write, `AgentSession` replaces every event the database now holds with `agentDisplayEvent(event)`. `persistedTranscriptCount` reports how many leading events the database holds for that buffer.

- Live listeners still receive the original event before it is saved.
- The projection is idempotent, so readers that project again see the same result.
- Appends never rewrite persisted rows: the transcript writer rewrites from the start only for a buffer it has not written before, and no code deletes a session's rows.

## Alternatives

- **Evict old events and read them back from SQLite on demand.** Rejected for now: every reader would need an asynchronous path, for a further saving of about 5% of the raw size.
- **Cap the in-memory event count.** Rejected: history pages and reply context address any sequence number of the current conversation.

## Rationale and Impact

The supervisor's history memory falls to roughly the size of the display projection, typically under 5% of the raw transcript for tool-heavy sessions.

Limits:

- Raw tool bodies of the current conversation are unavailable in memory. A future in-memory consumer that needs them must read the transcript.
- If the transcript write fails, events stay raw until a later write succeeds.

## Decision notes

Partially supersedes the [conversation storage](../development/conversation-storage.md) rule that supervisor memory retains original events.
