---
title: "Create new pages without a generated description"
description: "Stops Mew from writing a title-based description into new Markdown, representative pages, and database row pages, including wiki pages. Narrows ADR 0191 and records the validation consequence."
status: "accepted"
created: "2026-12-15"
partiallySupersedes:
  - 0191-wiki-only-descriptions.md
---

# 0247. Create new pages without a generated description

## Context

New Markdown files, generated representative pages, and database row pages in the wiki received `description: "<title>"`. The placeholder repeated the title, added no discovery value, and stayed in documents that authors never revisited.

## Decision

New pages get only `title`, `created`, and `updated` frontmatter in every location, including the wiki and the demo workspace. Database row pages add no description; a database column named `description` still writes its value. Existing descriptions, renames of legacy `태스크: 제목` placeholders, and metadata copied with moved documents stay unchanged.

## Alternatives and rationale

Keeping the title as a placeholder passes validation but hides which pages still need a real description. Generating a description from the body requires content that a new page does not yet have.

## Consequences

A new wiki page fails `npm run check:docs` until its author writes a description. This makes missing descriptions visible instead of masking them with the title.

## Decision notes

Supersedes only the "generate a starting description for new wiki pages" clause of [ADR 0191](0191-wiki-only-descriptions.md). The wiki description requirement and its validation scope remain.
