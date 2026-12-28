---
title: "Mew documentation entry point"
description: "Agent boot route: wiki discovery by description, other docs by path/text, English authoring, execution rules, and write-back."
created: "2026-10-06"
updated: "2026-12-28"
---

Mew owns these policies; write project docs in English. Read [AGENTS](../../AGENTS.md) & [execution rules](development/getting-started.md); read [doc rules](README.md) before editing docs; skip [README](../../README.md) unless overview/setup needed.

```bash
node server/document-descriptions.ts                        # Current wiki
node server/document-descriptions.ts .mew/docs/development # Shared contracts
node server/document-descriptions.ts .mew/docs/features    # Feature behavior
```

- Outside wiki (`docs/`): search filename/heading/text (narrow dir). Load only relevant current docs/decisions; history/research only for provenance (no recursive loads); MOCs optional.
- Write-back: update owning contracts + wiki descriptions + existing decision/verification owners; run `npm run check:docs` + execution-rule checks.
