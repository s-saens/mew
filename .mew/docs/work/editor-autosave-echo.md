---
title: "Preserve newer edits after a Markdown autosave"
description: "Records disk bridge fixes and local verification for lost Hotview paragraphs after autosave echoes and caret jumps during concurrent external Markdown appends."
created: "2026-11-25"
updated: "2026-12-10"
---

## Reproduction and fix

A collaboration client added two paragraphs while an earlier snapshot was saved to disk. The bridge ignored the first file notification as an autosave echo. A later timestamp-only notification triggered another read after the first notification consumed the echo entry. The bridge then treated the older disk body as an external edit and removed both newer paragraphs from the room.

The bridge now compares the disk body with the last body it observed on disk. The [collaboration room contract](../development/collaboration.md#collaboration-rooms-yjs-relay) defines how the watcher handles repeated notifications, frontmatter, and external body edits.

## Verification and runtime application

- `server/collabAgent.test.ts` reproduced the loss before the fix. After the fix, it preserved both paragraphs through the autosave, repeated notification, and frontmatter-only edit, then relayed a subsequent external body edit.
- The collaboration relay and headless DOM tests passed. Isolated Chromium tests passed for reconnect, editor handoff at desktop and mobile widths, and editor error recovery. The Markdown serializer tests also passed.
- `npm run build` passed, including TypeScript, with Vite chunk-size warnings. Scoped lint passed.
- Wiki descriptions passed validation. The repository link check reported 39 existing errors, including a missing parent link target from the collaboration contract. It reported no errors for the new links.

The fixture reproduces a text-loss mechanism. The reported document and session remain unverified. The server-side change requires a server reload to take effect. Deployment and server lifecycle operations were outside this task.

## Caret position during external appends

On December 10, the WebSocket regression fixture reproduced a caret jump from an unsaved paragraph into an externally appended paragraph. The processed disk body replaced the live paragraph and redirected subsequent typing. The bridge now inserts complete appended blocks after the live body, preserving the existing Yjs nodes.

`server/collabAgent.test.ts` passed on JS Yjs and Rust yrs. It checks repeated appends during unsaved typing, continued typing at the preserved caret, and an append coalesced with an autosave notification. The desktop and mobile Chromium handoff tests and scoped lint also passed. Wiki descriptions passed validation. The link check still reports 36 missing targets, and the full TypeScript check reports an unused import in `AgentPanel.tsx`. The running server still needs to load the change.
