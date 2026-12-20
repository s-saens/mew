---
title: "Multilingual public documentation and user-first READMEs"
description: "Partially supersedes ADR 0088 by maintaining public user documentation (root README and docs/) in English, Korean, Japanese, and Simplified Chinese while keeping internal project knowledge in .mew/docs/ in English."
created: "2026-12-20"
updated: "2026-12-20"
status: accepted
decisionMakers:
  - User
  - Agent
partiallySupersedes:
  - 0088-english-project-documentation.md
---

## Context

Under [ADR 0088](0088-english-project-documentation.md), Mew maintained both internal project documentation (`.mew/docs/`) and public user guides (`docs/`) in English only, retaining legacy `docs/guides/getting-started-{ko,ja,zh}.md` paths with English bodies and compatibility notices.

For end users reading localized root READMEs (`README.ko.md`, `README.ja.md`, `README.zh-CN.md`), clicking documentation links led back to English-only guides and exposed internal maintainer notices explaining why legacy paths remained in English. The project owner requested full localized public guides across Mew's four UI languages and removal of internal maintenance notices from user-facing pages.

## Decision

- Maintain public user documentation in four languages matching Mew's supported UI locales:
  - English (canonical source): `README.md`, `docs/`
  - Korean (`ko-KR`): `README.ko.md`, `docs/ko/`
  - Japanese (`ja-JP`): `README.ja.md`, `docs/ja/`
  - Simplified Chinese (`zh-CN`): `README.zh-CN.md`, `docs/zh-CN/`
- Cross-link the four languages at the top of each root README and key public entry pages (`docs/README.md`, `docs/why-mew.md`, `docs/guides/MOC.md`, `docs/guides/getting-started*.md`).
- Keep `docs/guides/getting-started-{ko,ja,zh}.md` populated with actual up-to-date localized installation guides rather than English placeholders with compatibility notices, preserving existing incoming links without exposing internal history to users.
- Keep internal project knowledge (`.mew/docs/`), tasks (`.mew/tasks/`), notes (`.mew/notes/`), and first-party instructions in `resources/` in English as established by [ADR 0088](0088-english-project-documentation.md).
- Keep public pages free of internal maintenance excuses, legacy path compatibility disclaimers, and agent-only workflow clutter.

## Alternatives

- Keep all `docs/` guides English-only and translate only root READMEs. Rejected because non-English users immediately hit English pages and compatibility disclaimers upon clicking any link.
- Translate `.mew/docs/` as well. Rejected because internal engineering contracts, work logs, and ADRs benefit from a single English source language for maintainers and coding agents.

## Rationale and consequences

Separating public user docs (`docs/`, multilingual) from internal project knowledge (`.mew/docs/`, English) serves both audiences directly: end users read installation, feature, configuration, and operations guides in their own language, while internal contracts remain single-source. When public guides in `docs/` change, maintainers update the English source first and sync `docs/ko/`, `docs/ja/`, and `docs/zh-CN/` directly from that finalized source, verifying all relative links and shared heading anchors with `npm run check:docs`.
