---
title: "Attachment labels in agent history"
description: "Records attachment and document labels in history results, the removal of duplicate image data from restored questions and reply excerpts, and local verification."
created: "2026-11-16"
updated: "2026-12-02"
---

Replace uploaded attachment references in history titles and excerpts with localized media or file labels. The [conversation contract](../features/terminals-agents-automation/agent-conversations-queue-and-restoration.md#history-search) defines the display; stored messages and search data remain unchanged. Truncated references without a recognizable extension use the file label.

Local verification: `npm run build` and `npm run lint` passed with warnings. History preview browser tests passed at desktop and mobile widths in both themes, and unit tests covered media types, ordinary document references, truncated titles, and all four UI languages. `npm run check:docs` found no description errors and reported 39 unrelated link errors. No deployment or server restart was performed; physical-device verification remains open.

## Document reference follow-up

History titles and excerpts also display document references as localized document labels, including titled and legacy references. Existing attachment labels and search data remain unchanged. Local verification on November 17: `npm run build` and `npm run lint` passed with warnings; focused unit and history preview UI tests passed at desktop and mobile widths in both themes. `npm run check:docs` reported no description errors and 39 unrelated link errors. No deployment or server restart was performed; physical-device verification remains open.

## Images in restored questions

Codex replayed an uploaded screenshot as an extra text frame. Opening or copying the question exposed the encoded image, and quoting it could displace text after the image. Mew now removes the duplicate link when it restores the question and builds a reply. [Question and reply behavior](../features/terminals-agents-automation/agent-conversations-queue-and-restoration.md#reply-to-a-message).

An isolated Chromium regression reproduced the issue with a 16 KiB payload. After the fix, expanding the question showed one working preview button, and copying returned the original sentence. The test passed at desktop and mobile viewport sizes in both themes.

All 101 focused tests passed locally, including saved transcript reconciliation, reply quotation, and queue attachment delivery through the Codex and Claude test adapters. The build and lint passed with warnings. The documentation check validated all descriptions and reported the same 37 link errors recorded before the change. Verification covered the local build and test fixtures only.
