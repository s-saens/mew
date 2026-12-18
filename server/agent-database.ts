import fs from 'node:fs'
import path from 'node:path'
import { isDbId } from '../packages/editor/src/database/databaseMarkdown.ts'
import { canUse, unrestrictedFiles } from './access-policy.ts'
import { validateAgentPath } from './agent-text-edit.ts'
import { getScopedDatabaseView, updateDocumentCells, type CheckedCellChange } from './db/databaseService.ts'
import { isDbConfigured } from './db/pool.ts'
import { scopedDatabaseDocument } from './db/scopedDocument.ts'
import { DEFAULT_PROJECT, resolveProjectPath, WORKSPACE_PROJECT, workspaceContext, workspacePaths } from './paths.ts'
import type { RequestAuth } from './reqAuth.ts'
import { resolveWorkspaceScope } from './workspace-scope.ts'

const target = {
  path: { type: 'string', description: 'Workspace-relative Markdown path including the Wiki folder, if any.' },
  databaseId: { type: 'string', description: 'UUID from the data-mew-db block in this document.' },
}
const cell = { anyOf: [
  { type: 'string' }, { type: 'number' }, { type: 'boolean' }, { type: 'null' }, { type: 'array', items: { type: 'string' } },
] }
const MAX_CELLS = 100
const MAX_ROWS = 100

export const readDatabaseTool = {
  name: 'read_database',
  description: 'Read a Mew document database. Returns columns and rows keyed by ID. Use nextOffset to read more rows.',
  inputSchema: {
    type: 'object', required: ['path', 'databaseId'], additionalProperties: false,
    properties: { ...target, offset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: MAX_ROWS } },
  },
  annotations: { readOnlyHint: true },
}

export const updateCellsTool = {
  name: 'update_database_cells',
  description: 'Update existing cells together in an editable managed Mew database. Copy rowId, columnId and exact expected values from read_database. Reread on conflict.',
  inputSchema: {
    type: 'object', required: ['path', 'databaseId', 'changes'], additionalProperties: false,
    properties: { ...target, changes: {
      type: 'array', minItems: 1, maxItems: MAX_CELLS,
      items: {
        type: 'object', required: ['rowId', 'columnId', 'expected', 'value'], additionalProperties: false,
        properties: { rowId: { type: 'string' }, columnId: { type: 'string' }, expected: cell, value: cell },
      },
    } },
  },
  annotations: { readOnlyHint: false, destructiveHint: true },
}

function validCell(value: unknown) {
  return value === null || typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)
    || (Array.isArray(value) && value.every(item => typeof item === 'string'))
}

function parseChanges(input: unknown): CheckedCellChange[] {
  if (!Array.isArray(input) || !input.length || input.length > MAX_CELLS) throw new Error(`Supply 1 to ${MAX_CELLS} cell changes`)
  const seen = new Set<string>()
  for (const change of input) {
    if (!isDbId(change?.rowId) || !isDbId(change.columnId) || !validCell(change.expected) || !validCell(change.value)) {
      throw new Error('Each change requires rowId, columnId, expected and value')
    }
    const key = change.rowId + ':' + change.columnId
    if (seen.has(key)) throw new Error('Supply only one change per cell')
    seen.add(key)
  }
  return input
}

async function databaseDocument(auth: RequestAuth, rel: string, id: string, write: boolean) {
  if (!isDbConfigured() || !canUse(auth, 'database') || !unrestrictedFiles(auth, WORKSPACE_PROJECT, write)) {
    throw new Error('Database access denied')
  }
  const file = resolveProjectPath(WORKSPACE_PROJECT, rel)
  if (fs.realpathSync(file) !== path.join(workspacePaths.root, rel) || (write && file.split(path.sep).includes('archives'))) {
    throw new Error('Unsupported document path')
  }
  const document = await scopedDatabaseDocument(auth, WORKSPACE_PROJECT, rel, id, write)
  if (!document) throw new Error('Database reference missing or read-only in this document')
  return document
}

export async function agentDatabaseRequest(
  args: Record<string, unknown>, write: boolean, authorize: (label?: string) => Promise<RequestAuth>,
) {
  const rel = args?.path
  validateAgentPath(rel)
  if (!/\.md$/i.test(rel) || !isDbId(args.databaseId)) throw new Error('Supply a Markdown path and databaseId')
  const id = args.databaseId.toLowerCase()
  const changes = write ? parseChanges(args.changes) : null
  const auth = await authorize()
  const root = workspacePaths.root
  const scope = resolveWorkspaceScope(auth, { workspacePath: root, projectPath: workspaceContext.getStore()?.projectPath ?? root })
  return workspaceContext.run(scope, async () => {
    const document = await databaseDocument(auth, rel, id, write)
    if (changes) {
      await authorize(`${rel} · DB ${id} · ${changes.length} cell(s)`)
      // Recheck the connection and the saved embed after approval and any wait for the writer lock.
      const updates = await updateDocumentCells(DEFAULT_PROJECT, id, changes, async () =>
        databaseDocument(await authorize(), rel, id, true))
      return JSON.stringify({ updated: updates.length })
    }
    const { offset = 0, limit = 25 } = args
    if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0 ||
        typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > MAX_ROWS) throw new Error('Invalid offset or limit')
    const { title, kind, columns, rows } = await getScopedDatabaseView(DEFAULT_PROJECT, id, document, { page: { offset, limit: limit + 1 } })
    const result = JSON.stringify({ databaseId: id, title, kind, columns, rows: rows.slice(0, limit), nextOffset: rows.length > limit ? offset + limit : null })
    if (Buffer.byteLength(JSON.stringify(result)) > 1_900_000) throw new Error('Database response too large. Reduce limit.')
    return result
  })
}
