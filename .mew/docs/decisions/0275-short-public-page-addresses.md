---
title: "0275 — Short public page addresses with optional custom names"
description: "Replaces `/{projectId}/{path}` public page addresses with `/{code}` or `/{custom name}` per publication. Codes are 8 random characters without confusable letters; owners can set a validated, unique custom name from the publishing panel. Partially supersedes ADR 0267's address rule."
created: "2026-12-18"
status: accepted
applicationStatus: "Implemented and verified locally. Host restart for server code and separate central Mewlink deployment remain user actions."
partiallySupersedes:
  - "[ADR 0267 — path-addressed public pages](0267-path-addressed-public-pages.md)"
related:
  - "[ADR 0097 — public file and folder capability links](0097-public-file-folder-links.md)"
---

## Context

ADR 0267 addressed public pages as `/{projectId}/{project-relative path}`. The links were long, exposed the project name and folder layout, and changed when a project was renamed or a duplicate project was registered. The owner asked for `{mew address}/{file id}` and the option to choose the visible name.

## Decision

- **Address.** Each publication record has a `code`: 8 characters drawn from `23456789`, lowercase `a`–`z` without `l`, and uppercase `A`–`Z` without `I` and `O` (57 symbols, about 46 bits). The page address is `/{name or code}`; a published folder adds the inner path, `/{name or code}/{path inside the folder}`. Mewlink uses the same path after `/{user}/{device}`. `/{projectId}/{path}` is removed. `/share/{f|d}/{id}` capability links keep working.
- **Custom name.** The owner may set one name per publication: 2–64 characters of lowercase Latin letters, digits, Hangul and single inner hyphens. All-digit names and host route names (`api`, `assets`, `share`, `central`, `auth`, and similar) are reserved. A name used by another publication, as a name or a code, is rejected with `name-taken`. Clearing the name returns the address to the code. Renaming breaks the old name link; there are no aliases.
- **Lifetime.** Switching between view and edit keeps the code and name. Making an item private retires its code; a named record stays as a private placeholder so the name survives. Publishing it again draws a new code and restores the name. Cascading a folder setting turns named nested records into placeholders instead of deleting them.
- **Media.** Referenced media outside the publication is requested as `raw?from={document}&src={reference as written}`; the server resolves the reference against the published document and requires that exact reference.
- **Control.** The publishing panel shows the current address in its **Copy public link** row. A pencil switches the row to an inline name field: Enter saves, Escape closes the menu without saving. For edit-allowed items, the field warns that anyone who guesses a custom name can edit.

## Alternatives and rationale

- A 6-character hash of the path: short, but deterministic hashes are guessable from the path and collide across 16 million values; renaming the file would change it.
- Keeping project and path: readable, but long and leaks structure, as described above.
- Name aliases after renames: kept out until needed.

Random codes are unguessable enough for view links. A custom name is a deliberate choice to be guessable, so edit-allowed items show a warning.

## Consequences

- Links issued under ADR 0267 (`/{projectId}/{path}`) stop working. Existing publication records receive a code the next time they are written; until then they keep their `/share/…` capability URL.
- A single-segment path such as `/missing` now reaches the public page route and answers 404 when no publication uses it.
- Central Mewlink admits `/{user}/{device}/{key}` after its separate deployment.

Current contracts: [feature](../features/appearance-accounts-operations/accounts-roles-feature-permissions-and-guest-sharing.md#public-file-and-folder-links), [access boundary](../development/access-control.md#public-capability-links), [connection](../development/remote-access.md#public-file-and-folder-links). Verification: [work record](../work/public-file-folder-links.md#short-addresses-2026-12-18).
