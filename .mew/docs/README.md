---
title: "Mew documentation rules"
description: "Ownership, documentation language policy (English internal wiki, multilingual public docs), wiki-only description discovery, and concise authoring rules for Mew documentation. Defines current versus historical records, same-task write-back, metadata, links, and validation."
created: "2026-10-06"
updated: "2026-12-28"
---

# Documentation authoring and navigation rules

Mew owns repo rules/docs ([ADR 0001](decisions/0001-independent-project.md)); Liiiiv policies don't apply. Product usage: [public docs](../../docs/README.md).

## Documentation language

- **Internal** (`.mew/docs/`, `.mew/tasks/`, `.mew/notes/`, first-party `resources/`): **English** regardless of response lang ([ADR 0088](decisions/0088-english-project-documentation.md)).
- **Public**: canonical **English** (`README.md`, `docs/`), **Korean** (`README.ko.md`, `docs/ko/`), **Japanese** (`README.ja.md`, `docs/ja/`), **Simplified Chinese** (`README.zh-CN.md`, `docs/zh-CN/`). Finalize English first -> translate directly per target preserving shared anchors & repo-relative links; omit internal maintenance notices and legacy compat disclaimers ([ADR 0279](decisions/0279-multilingual-public-documentation.md)).
- **Keep verbatim**: code, commands, identifiers, machine metadata, third-party/license text, metadata keys/IDs/dates/status tags. Doesn't change UI langs, lang skills, or other projects' default lang.

## Finding the documents you need

1. Read [AGENTS](../../AGENTS.md) & [execution rules](development/getting-started.md); skip [README](../../README.md) unless overview/setup needed.
2. Pick wiki by path + frontmatter `description`, other docs by path/heading/text.
3. Read only selected current bodies & decisions; history/research only for provenance (no recursive loads; never infer impl from title/mtime).

```bash
node server/document-descriptions.ts                         # Project wiki
node server/document-descriptions.ts .mew/docs/development  # One scope
node server/document-descriptions.ts --repository           # All wiki roots
npm run check:docs
```

Catalog reads YAML headers, defaults to `.mew/docs/`; repo check covers `.mew/wiki/`, `.mew/docs/`, `wiki/`. `--all` includes history; skips hidden/symlinks/archives. Link check has its own scope; MOCs optional ([ADR 0191](decisions/0191-wiki-only-descriptions.md)). Descriptions guide selection; body owns facts/status.

## Document placement

| Content | Canonical home |
| --- | --- |
| Install, usage, config, self-hosting, contributing | `docs/` |
| Feature reqs, behavior, entry points, acceptance criteria | `.mew/docs/features/` |
| Shared impl, storage, comms, UI contracts | `.mew/docs/development/` |
| Publishing, service, maintenance procedures | `.mew/docs/operations/` |
| Technical choices & reversals | `.mew/docs/decisions/` |
| Design, impl, execution, rollout records | `.mew/docs/work/` |
| Original investigations & comparisons | `.mew/docs/research/` |
| Superseded impls & evidence | `.mew/docs/history/` |
| Business materials | `.mew/docs/business/` |
| Task status, dates, assignees, tags | `.mew/tasks/` |
| Free-form work & practice | `.mew/notes/` |
| Built-in skills & tool instructions | `resources/skills/`, `resources/help/` |
| Originals, app assets, public doc images | `assets/`, `public/`, `docs/assets/` |

**Ownership ([ADR 0087](decisions/0087-documentation-role-boundaries.md))**: verify owner before moving (1 fact = 1 current owner, link elsewhere; folder move alone ≠ ownership). Task metadata -> tasks; design/verification evidence -> linked work records. Separate local vs prod and implemented vs planned. Keep original research/history; move superseded records to history intact (keep uncertainties); record observation date & current canonical source in work/research records. Consolidation keeps unique facts, figures, code, checkboxes, uncertainties; age alone ≠ deletion.

## Parent files

Relative paths in frontmatter `상위파일` (string or string[]); child lists/contextual links in body. Keep existing feature `parent` IDs (different purpose).

## Writing descriptions

Maintained wiki MD requires nonempty `description` in first YAML block (1–2 sentences: owning topic, coverage, status, search terms; specs stay in body). Root README, public guides, tasks, notes, non-wiki docs omit discovery descriptions by default (keep existing metadata & skill/package formats). Missing/empty `description`, invalid YAML, or legacy `desc` fails wiki check; update when scope/status changes.

## Ownership and updates

Feature reqs/acceptance criteria live in owning feature docs ([feature rules](features/README.md)); link shared contracts, usage, config, ops to owners.

| Change | Write-back |
| --- | --- |
| Code, feature, config, operating behavior | Update owning current docs & wiki descriptions in same task |
| Arch, tech choice, shared contract, reversal | Record in `decisions/`; link superseded, keep history |
| Impl or verification work | Log purpose, behavior, checks, outcomes, limits in existing work record |
| Routine prose edit | Update current owner; no duplicate log |
| File or heading move | Fix inbound links & anchors in same task |

- Keep original decisions/migrated sources in history; no secrets/temp debug logs; retain root `README.md`, `AGENTS.md`, `CLAUDE.md` & skill/package formats; keep existing MOCs/representative pages for link/Documents compat.
- Run `npm run check:docs` from root; links must resolve in-repo (private/excluded paths -> inline code + prerequisites; never depend on another local checkout). Historical refs = evidence; current links -> canonical owners.
- **Anchor limit**: link checker verifies files & repo bounds, **not heading anchors** — inspect changed anchors & inbound links manually; keep shared anchors or update callers together. Follow [execution rules](development/getting-started.md).

## Writing readable guides

- 1 file = 1 reader/task; split independent subjects for retrieval without arbitrary limits or tiny fragments.
- Lead with purpose/contract; short concrete sentences, 1 topic/paragraph; tables for comparisons, bullets for rules; keep conditions, exceptions, actor responsibilities, uncertainty, code, links.
- Introduce features/screens without repeating full specs; getting-started order: prerequisites -> install -> login -> first task; state unpublished release limits. Usage guides: task, start, result -> link impl/verification to owners; current before historical. Language editions: keep sequence, scope, shared anchors; fix inbound links on moves.
- **Public screenshots**: `docs/assets/screenshots/` (relative links + specific alt text); real UI + example data in fresh browser context; default **Midnight with Mewpet visible** unless illustrating another setting; record capture date, viewport, mocked responses, physical-device use in introducing doc; no private accounts/files/chats/secrets; never authorizes server lifecycle ops.
- Inspired by [code-server](https://github.com/coder/code-server), [HedgeDoc](https://docs.hedgedoc.org/), [AFFiNE](https://docs.affine.pro/); Mew rules authoritative.

## Project materials and runtime state

- Git-tracked: `.mew/docs`, `.mew/tasks`, project settings. Exclude `.mew/notes` from default current-contract nav. Define retention/sharing for collaboration data (e.g., comments); location ≠ temporary.
- `MEW_DATA_DIR`: accounts, sessions, edited skills. Adopting `.mew/temp` uploads -> copy to permanent asset path & update links; never delete a referenced file solely for its path.
