---
name: compact-docs
description: "Compress prose-heavy wiki and technical documents into concise bullets, tables, and scoped links while preserving full context, conditions, rationale, and factual fidelity for both humans and AI agents."
---

# Compact documentation formatting

Rewrite verbose prose into scannable, token-efficient Markdown without degrading human readability or AI comprehension.

## Scope and boundaries

- **Target scope**: Edit only explicitly requested files or folders. Leave unrelated documents, history/raw archives, and third-party/license texts untouched unless requested.
- **Language**: Preserve each file's existing language (do not translate unless requested) and follow repository language rules.
- **Metadata**: Keep frontmatter keys (`title`, `created`, `updated`, `description`, `상위파일`, `parent`, status tags) valid and accurate; update `description` and `updated` when scope or content changes.
- **Ownership**: Keep each fact in one canonical owner; do not merge separate document roles merely to shorten files.

## Core compression rules

1. **Telegraphic phrasing, intact logic**
   - Drop filler verbs, throat-clearing, and narrative padding.
   - Always keep **subject/scope, conditions, exceptions, actor responsibilities, and exact thresholds/values**.
   - Bad: `Cache revalidation required. Keep old styles.` (missing target and reason)
   - Good: `HTML/CSS/JS responses: cache revalidation required; keep legacy carousel styles (prevents cached HTML breakage).`
2. **Keep brief rationale (`— why`)**
   - Attach a short `— <reason>` clause to non-obvious constraints or decisions so readers and agents can handle edge cases accurately.
3. **Match structure to information shape**
   - Independent rules/facts → nested bullets (`- **Topic**: rule`).
   - Mappings, comparisons, file ownership, field specs, timelines → Markdown tables or `key: value` bullets.
   - Ordered procedures, workflows, state transitions → numbered lists or `A → B → C`.
4. **Use scoped links (avoid multi-hop blindness)**
   - Keep the current document's core constraints inline; link out only to content owned elsewhere.
   - Add a short scope cue next to links when helpful (e.g., `[execution rules](../development/getting-started.md) — build/verification policy`) so agents know whether to open them.
   - Preserve incoming/outgoing relative links and shared heading anchors, or update callers in the same task.
5. **Deduplicate within the file**
   - State each rule once in its primary section and cross-reference instead of repeating it across paragraphs.

## Compression intensity by document type

| Document type | Intensity | Rules |
| --- | --- | --- |
| Feature specs, dev contracts, operations/runbooks, index pages | **High** | Strict bullets, tables, telegraphic clauses; lead with scope/contract |
| Decisions (ADRs), research, work/verification records, drafts/applications | **Balanced** | Compress facts, checklists, metrics, and outcomes into bullets/tables; keep short sentences for trade-offs, rejected alternatives, rationale, or external-facing copy |
| Protected verbatim elements | **None** | Never alter code blocks, CLI commands, identifiers, config keys, URLs, direct quotes, dates, numbers, checkboxes, legal text, or explicit uncertainty (`unmeasured`, `unverified`, `planned`) |

## Verification checklist

Before finishing, compare each edited file against its original:

- [ ] Every unique fact, constraint, exception, actor boundary, date, number, command, path, and link is preserved (unless explicitly removed by request).
- [ ] Distinctions between **implemented**, **planned**, **verified locally**, **deployed**, and **unmeasured** remain explicit.
- [ ] Frontmatter YAML is valid and wiki `description` still matches the body.
- [ ] Repository documentation checks pass when available (e.g., `npm run check:docs`).
