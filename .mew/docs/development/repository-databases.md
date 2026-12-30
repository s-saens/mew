---
title: "Managed database repository storage"
description: "Defines version 1 JSONL snapshots, SQLite publication and recovery, clone import, workspace isolation, conflict handling, legacy enrollment, opt-out and test isolation for managed document databases."
created: "2026-12-22"
updated: "2026-12-30"
---

## Storage boundary

[ADR 0287](../decisions/0287-repository-database-snapshots.md) covers managed document databases. See the [user guide](../../../docs/guides/database.md#storage-locations-and-sharing-scope) for cloning and configuration. Markdown still owns view settings. External PostgreSQL data and connection details stay outside the snapshot. Read-only scoped SQLite snapshots never bootstrap or import files.

The workspace root contains `.mew/databases/<UUID>.jsonl`. The first line holds format version 1, database identity, project and file namespace, title, owner path, timestamps, ordered column definitions and document references. Subsequent lines contain row UUIDs, positions, cells keyed by column UUID and optional [row page](database-row-pages.md) bindings and baselines. Page bodies remain separate Markdown files. Import regenerates physical names and binds local roots. It omits creator identities and server paths.

## Synchronization

- After catalog initialization, SQLite triggers mark tracked databases dirty in the same transaction as data, schema, page and reference changes. New managed databases enroll automatically. Trash status travels with the file. Permanent deletion removes it.
- Before commit, the writer serializes each dirty database and checks its SHA-256 digest against disk and the saved baseline. After commit it flushes a temporary file in the destination directory, checks disk again, renames the file and acknowledges the new digest. If publication fails, the server logs the pending write. The next catalog access retries. Matching content completes an interrupted acknowledgment.
- Normal database reads inspect the target before consulting the view cache. Catalog operations discover all snapshots. Changed clean files load transactionally and invalidate cached views. File stamps avoid hashing unchanged files on reads. A direct edit against a changed baseline requires reopening the view first.
- Missing tracked files, malformed snapshots, duplicate identities, symbolic links, or divergent local and disk changes block reconciliation. Preserve both versions and restore the last shared file before retrying a pending local publication. Review Git conflicts manually. A broken file can block a full catalog refresh. No automatic cell merge runs.

Use one server per checkout. SQLite serializes local writers. Independent filesystem writers can still race the final check and rename. Open clients need a fresh read after checkout. The catalog uses globally unique UUIDs, so two clones with the same IDs require separate SQLite stores. File publication takes time proportional to database size. Large edits and repeated saves can delay other writes.

## Verification

Run `node --test server/db/repositorySync.test.ts server/db/databaseService.test.ts` with the repository Node version. Both suites use temporary workspaces and SQLite stores with PostgreSQL migration disabled. The service test reopens a snapshot in a fresh catalog without PostgreSQL. Its integration suite requires `MEW_DB_TEST_DATABASE_URL`.

Create the project directory inside the temporary workspace before creating a managed test database. Otherwise, a snapshot left in the checkout can block catalog refresh and database creation when its project directory is missing.
