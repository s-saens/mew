---
title: "Agent answer work progress"
description: "Records the inline percentage for collapsed running answers, the themed expanded work-details layout, and local verification."
created: "2026-12-10"
updated: "2026-12-10"
---

The collapsed answer now shows a percentage in its header instead of a live feed below it. Expanded work details use the conversation's surfaces and dividers, with a thin progress track and flat tool rows. See the [conversation contract](../features/terminals-agents-automation/agent-conversations-queue-and-restoration.md#task-details).

Fourteen focused tests passed. Isolated Chromium verified live progress, keyboard disclosure, file links, completion, and horizontal fit at 1100px and 390px in Light, Dark, and Midnight. The app and server type checks passed. Targeted lint reported 46 existing warnings in `AgentPanel.tsx` and zero errors.

`npm run check:docs` validated 815 descriptions and reported the same 37 broken links as the baseline. Verification used local fixtures. The project build and deployment were skipped.
