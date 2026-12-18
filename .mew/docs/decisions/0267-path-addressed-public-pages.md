---
title: "0267 — Path-addressed public pages with view or edit access"
description: "Adds `/{projectId}/{path}` public page addresses on direct origins and Mewlink, a three-state private/view/edit publishing control in the explorer menu, and scoped anonymous editing. Public pages expose only referenced media and embedded databases read-only. Extends ADR 0097 and reverses the single-owner read-only restriction for new publications."
created: "2026-12-17"
updated: "2026-12-18"
status: partially-superseded
applicationStatus: "Implemented and verified locally. Host restart for server code and separate central Mewlink deployment remain user actions."
partiallySupersededBy:
  - "[ADR 0275 — short public page addresses](0275-short-public-page-addresses.md)"
related:
  - "[ADR 0097 — public file and folder capability links](0097-public-file-folder-links.md)"
  - "[ADR 0224 — require workspace login](0224-require-workspace-login.md)"
---

## Context

ADR 0097 published files and folders behind random capability URLs. The owner wants bookmarkable, distributable addresses such as `https://mew.liiiiv.life/saens/.mew/wiki/Tasks.md` or `https://link.mew.run/saens/win/saens/.mew/wiki/Tasks.md` that open only the editor. The publication itself must stay explicit per item, with private, view and edit choices, and an unpublished address must look missing. The single-owner change had reduced every public link to reading.

## Decision

- **Address.** ([ADR 0275](0275-short-public-page-addresses.md) replaces this with `/{name or code}`.) `/{projectId}/{project-relative path}` opens a standalone page. The project ID is the registry project name with whitespace replaced by `-`. Registry order decides duplicates: the first keeps the name, later ones get `-1`, `-2`, and so on. Names that collide with host routes (`api`, `assets`, `share`, numeric port entries, names starting with `.` or `_`, and similar) also take a suffix. Mewlink uses the same path after `/{user}/{device}`.
- **Authorization.** The existing publication store remains the only grant. A request resolves the most specific live publication that covers the path and reuses ADR 0097's publisher, root, symbolic-link, secret and permission checks. A missing or private path returns 404, and the direct HTML fallback also responds 404.
- **Modes.** Publications carry `access: view | edit`. Records written before this decision have no `access` field and stay view-only; legacy `mode: edit` records still require edit permission over their scope. Edit access saves existing text files with a version check. It rejects database row pages, adding or removing embedded databases, uploads, new files and other workspace operations.
- **Scope.** A published folder covers its descendants, so a page folder (`Name/_Name.md`) covers its subpages. A published leaf page that later gains children stays published at its folder. Media outside the publication is served only when a published Markdown document in it references that exact file. Embedded databases use the existing read-only scoped database view and require the document to reference the database. The full database view, inline AI, comments, collaboration and workspace chrome are not part of the page.
- **Control.** The explorer context menu's **Publishing** entry expands in place into icon-only private, view and edit choices. The menu also offers **Copy public link** for published items.

## Alternatives and rationale

- Keep random capability URLs only: unguessable, but not bookmarkable by project and path, and different on every republish.
- Expose project-relative paths through guest rules: removes the per-item publication and grants every logged-out visitor broad path access.
- Use stable internal project IDs or registry hashes: avoids renames changing the address, but makes addresses unreadable. Readable names match the requested URL shape; duplicates are rare and get deterministic suffixes.

Path addresses reveal file names that random IDs hid, so an unpublished address returns the same 404 as a missing one.

## Consequences

- Renaming a project, reordering duplicate same-name projects, or moving a published item changes its address. Old capability links keep working.
- Anonymous visitors can overwrite editable published documents. Saves use stale-version conflicts rather than real-time collaboration; an owner editor with the same file open sees an external change.
- Media referenced from a published document becomes readable by anyone who can open the page.
- Central Mewlink admits the new device paths only after its separate deployment. Host server code applies after a restart.

Current contracts: [feature](../features/appearance-accounts-operations/accounts-roles-feature-permissions-and-guest-sharing.md#public-file-and-folder-links), [access boundary](../development/access-control.md#public-capability-links), [connection](../development/remote-access.md#public-file-and-folder-links). Verification: [work record](../work/public-file-folder-links.md#path-addressed-pages-2026-12-17).
