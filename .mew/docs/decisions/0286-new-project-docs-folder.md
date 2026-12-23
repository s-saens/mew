---
title: "Use .mew/docs for new managed project documentation"
description: "Records the switch of new managed projects and the final Documents fallback from .mew/wiki to .mew/docs, and the explorer label change from Wiki to Documents."
created: "2026-12-21"
status: accepted
supersedes:
  - "[ADR 0175](0175-new-project-wiki.md)"
---

## Context

[ADR 0175](0175-new-project-wiki.md) created `.mew/wiki/` for new managed projects, and the explorer toggle said "Wiki". Mew itself uses `.mew/docs/`, and the owner prefers the plain "Documents" name in both the folder and the UI.

## Decision

Create `.mew/docs/` for newly created managed projects. When no saved setting, applicable fallback, root `docs/`, `.mew/docs/`, or `.mew/wiki/` exists, select `.mew/docs/`. Keep detecting existing `.mew/wiki/` folders and saved paths; do not move content. Label the explorer toggle "Documents" (ko 문서, ja ドキュメント, zh 文档).

## Alternatives and consequences

Keeping `.mew/wiki/` preserves ADR 0175's role distinction, but the name implies wiki software and differs from Mew's own layout. Projects already created with `.mew/wiki/` keep it. Running servers apply the change after reload.
