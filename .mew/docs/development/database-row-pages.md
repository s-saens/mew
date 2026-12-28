---
title: "Database row pages and field synchronization"
description: "Defines row-page paths, virtual database grouping in the Documents browser, navigation to the owning document, saved Wiki labels and bounded frontmatter reads, title renames, UUID migration, shared fields, and save permissions. Covers multi-project body saves, structural mutations, linked page deletion, recovery, and live updates."
created: "2026-11-03"
updated: "2026-12-28"
상위파일: "document-pages.md"
---

## Database Row Subpages

### Creation and name-based paths

Follows the [Row Page Decision](../decisions/0012-database-row-pages.md) and [Table Database Guide](../../../docs/guides/database.md). Converting the primary column to a page creates `<대표열 값>.md` directly beneath the document containing the DB. The `송상훈` row of a DB in `Books/_Books.md` is stored as `Books/송상훈.md`. If the source is the single document `Books.md`, it is converted to `Books/_Books.md` just like a regular child document. No separate `데이터베이스` document or DB UUID folder is created. A DB without an owning document creates pages at the project root. Synchronization adds no generated description, even inside a wiki root ([ADR 0247](../decisions/0247-no-generated-page-descriptions.md)). Existing values and database columns still follow the shared field contract.

Filenames retain Korean characters and spaces, while path separators and OS-reserved characters are replaced with spaces. Prefixes avoid hidden, representative, and reserved names, and long names are shortened. If a file or folder with the same name exists, numbers starting at 2 are appended without overwriting. Row UUIDs and DB UUIDs remain in frontmatter and DB linkage data. Under [0093](../decisions/0093-database-row-title-renames.md), changing a page-type primary title renames the linked file in its current directory after save confirmation. A parent page renames its folder and representative together, retaining children and attachments. A manually moved or named path remains intact during unrelated synchronization; a later primary title change renames it within that selected location. Existing paths are not bulk-renamed on opening.

### Immediate title previews

Primary page title input publishes the same immediate explorer and open-tab previews as Task titles. Until confirmation, opening a page uses its existing path. `EditorDbApi.previewPageTitle` is an optional synchronous host hook; the Mew host resolves scoped absolute paths and publishes the preview. Completion follows the preview through confirmed path remapping and removes only the matching draft. A failed save restores the confirmed title while retaining newer input. After a primary title save or row event, the table refreshes linked page paths without replacing newer local title drafts.

Wiki directory listings read the saved frontmatter title, `_mew_database`, and `_mew_row` of each readable DB row page, including a folder's representative. A row with a manually chosen, older, or collision-adjusted filename therefore shows the same title after reopening the Wiki. Content changes invalidate the containing directory. When a representative changes, its folder label in the parent directory also refreshes. The Files explorer continues to list filenames.

For each eligible Markdown file, `server/tree-row-page-titles.ts` checks the opening delimiter and looks for a complete closing line in the first 4 KiB. If the header extends past that buffer or the delimiter ends at EOF without a newline, the bounded line reader handles it up to the existing 8 MiB limit. Both paths use the same YAML parser and access checks. Body text cannot supply missing row identifiers.

### Document browser grouping

While disk paths remain directly beneath the owning document ([ADR 0026](../decisions/0026-database-row-page-paths.md)), the Documents tree (`FileTree.documentPages`) groups owned databases under virtual DB items inside the owning document:

- `GET /api/tree?project=docs&path=...&v=1` attaches active (non-trashed) databases to their owning document target (`node.databases`) and, inside a directory listing, to the directory's representative file. Ownership uses `mew_databases.owner_path`, falling back to `mew_database_references` only when `owner_path` is null and a single document target references the database. Access-restricted owner documents are omitted.
- Empty databases (0 rows) and non-page databases also appear under their owning document, including single-file owner documents that have not been promoted to a folder.
- Only row pages whose `_mew_database` is owned by the current document are nested under that DB item. Manually moved row pages in another folder remain regular child pages there.
- Virtual DB items sit before regular child pages, use a non-path key (`mew-db:<databaseId>@<ownerTarget>`), expand/collapse their row pages (or render a leaf bullet when empty), open the owning document on click/Enter, and stay excluded from filesystem rename, delete, move, copy, and child-creation actions.
- Database creation, rename, and deletion broadcast tree invalidation for the owning document's parent and target so open document browsers refresh without a reload.
- Search trees automatically expand matching DB groups, and reveal requests expand both the owning document and the containing DB group. The Files explorer is unaffected.

### Legacy paths and structural mutations

Existing `데이터베이스/<DB UUID>/<행 UUID>.md` files are moved to name-based paths beneath the source document on the next regular DB query or edit. Body content, user properties, and row links are preserved, and document links and DB paths are adjusted together. If the owner path is missing or no longer exists, it is recovered only when exactly one source document contains the same DB. Only empty autogenerated DB representative files and empty folders are cleaned up; those with additional body content or other files are retained. Path migration is deferred during row page autosaves to preserve the save request's original path.

DB REST responses also return `documentPageMutations` when paths change. The host DB API saves project drafts and defers autosaving before the request, applies changes from successful responses to open tabs through `applyDocumentPageMutation`, and then resumes autosaving. The shared rename engine registers a rollback with the DB synchronization; parent and child moves are composed into original-to-final mappings, so tabs do not fetch intermediate paths. Linked row paths and nested DB owner paths are updated in the same DB transaction. If the working folder changes while waiting, the request is not executed, and responses already in progress are not applied to tabs in the new folder. Moving a DB's owning document through regular document operations after document creation also updates `owner_path`.

### Shared fields and save baselines

Frontmatter `title` is shared with the primary column, and other columns use their display names as field names. Numbers, booleans, and multiple selections are stored as YAML numbers, booleans, and string arrays. Selection types and options are passed to the Hotview property editor through existing `mew:field` comments and are not mixed with same-named fields or options in regular documents. `_mew_database` and `_mew_row` are linkage identifiers and are hidden from the property view. `상위파일` stores the path from the row page to the document that owns the DB. `created` and `updated` are not forcibly created, and body edits on DB pages do not automatically update an existing `updated` either.

In a project row page, **Parent File** resolves the stored owner path relative to the current file. The editor checks read access with a scoped `HEAD /api/raw` request and opens the owner in the same tab. This also works when the row is in a different folder. A missing or inaccessible owner leaves the row open.

`server/db/rowPages.ts` compares paths, last shared values, and column names in `mew.row_pages` to apply only fields changed in frontmatter to the DB. The baseline's `pathTitle` records the last filename-synchronized title separately from the current shared values. Older baselines fall back to their stored primary value. Row-page autosaves and background file-watcher refreshes update shared fields while retaining `pathTitle`; a subsequent ordinary query or edit performs any deferred rename. Background refreshes cannot deliver mutations to a requesting browser, so they must leave structural changes for that request. DB changes write the corresponding fields back to the file while preserving the body and other properties. Renaming a column removes the old frontmatter key. All values to be changed are validated, and if the DB transaction fails, files and renames are rolled back too. This recovery handles runtime exceptions; it is not a persistent file transaction that recovers from forced process termination.

`server/db/rowPageIntegration.ts` connects file autosaving and external file watching. Saves that synchronize linked fields require the DB capability and project-wide modification permission. Comparison against the save baseline `expectedContent` prevents an older draft with only body edits from overwriting the latest shared fields, and saves are rejected if the same field was changed to different values. Regular document saves and moves do not depend on Postgres availability. Document moves adjust linked paths; if the recorded file is missing, recovery searches within the project for a document matching both linkage UUIDs. Symlinks, hidden folders, archives, and access-blocked folders are excluded from this recovery search, and no candidate is automatically chosen if multiple candidates exist for the same row.

### Multi-project body saves

An explicitly scoped file request can edit the body of an existing linked page in its actual working root. Mew compares the submitted frontmatter with the save baseline to distinguish a body edit from a property edit. A successful body save retains the exact frontmatter from disk, including newer shared field values and the DB and row identifiers. The save uses the file path and file permission checks for the scoped request and performs no Postgres synchronization. See the [scoped workspace contract](workspace-sessions.md#current-postgres-restriction).

If both the draft and the file changed the body to different content, the save returns HTTP 409. It also returns HTTP 409 if the page disappeared or its binding changed since opening. Resolve the conflict against the current file before retrying. Use single-project mode to change properties or linkage.

### Detaching and live updates

Deleting a row while its primary column has the page type also removes the Markdown file bound to the row’s database and row UUIDs. For a folder page, deletion removes its representative file and preserves children and attachments. If another file occupies the recorded path with different linkage, or the path passes through a symlink, deletion fails. If the path is missing, Mew uses the unique-match recovery described above. The editor that requested deletion closes the tab for the removed file. A later save from a draft of the deleted page returns HTTP 409. [ADR 0234](../decisions/0234-delete-linked-page-with-row.md) records the deletion rule.

Converting a page back to text retains its path and body and stops field synchronization. Converting the same row back to a page reuses its document. Deleting a text-mode row or deleting the entire DB retains existing page bodies. Back up Postgres and files together because Markdown alone cannot restore DB definitions, options, or all rows.

Row pages opened in the active editor pane subscribe to their DB row and schema events and reread the file. Tabs without unsaved changes immediately display the latest frontmatter; drafts being edited are preserved, and shared fields are merged on save. Column types use the existing property editors for numbers, selections, multiple selections, and so on; numbers, arrays, and empty values saved in subpage Hotview retain YAML number, array, and `null` types.

## Verification

See the [row-page regression checks and recorded limits](document-pages.md#verification). Shared document structure and link adjustment follow the [parent/child page contract](document-pages.md#change-handling); isolated database execution follows the [development rules](getting-started.md#postgres-database-verification).
