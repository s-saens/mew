import type { TreeDatabase, TreeNode } from '../api/client'

export const DB_GROUP_PREFIX = 'mew-db:'

export function dbGroupPath(ownerTarget: string, databaseId: string): string {
  return `${DB_GROUP_PREFIX}${databaseId}@${ownerTarget}`
}

export function isDbGroupPath(path: string): boolean {
  return path.startsWith(DB_GROUP_PREFIX)
}

export interface DocumentDatabaseGroupNode extends TreeNode {
  databaseGroup: {
    id: string
    title: string
    kind?: 'managed' | 'external'
    ownerPath: string
    ownerTarget: string
  }
}

export function isDatabaseGroupNode(node: TreeNode): node is DocumentDatabaseGroupNode {
  return 'databaseGroup' in node && Boolean((node as DocumentDatabaseGroupNode).databaseGroup)
}

/** Prefer the most recently loaded representative DB list when present. */
export function resolveOwnerDatabases(
  representativeDbs?: readonly TreeDatabase[],
  nodeDbs?: readonly TreeDatabase[],
): TreeDatabase[] {
  const source = representativeDbs ?? nodeDbs ?? []
  const seen = new Set<string>()
  const result: TreeDatabase[] = []
  for (const db of source) {
    if (!db.id || seen.has(db.id)) continue
    seen.add(db.id)
    result.push(db)
  }
  return result
}

/**
 * Split a document page's child entries into virtual DB group nodes (for DBs owned by
 * this document) and regular child pages. Row pages belonging to a DB owned by another
 * document (e.g. manually moved here) stay in `regular`.
 */
export function partitionDocumentChildren(
  ownerTarget: string,
  ownerPath: string,
  rawChildren: readonly TreeNode[],
  ownerDatabases: readonly TreeDatabase[],
): { dbNodes: DocumentDatabaseGroupNode[]; regular: TreeNode[]; children: TreeNode[] } {
  if (!ownerDatabases.length) {
    const regular = [...rawChildren]
    return { dbNodes: [], regular, children: regular }
  }
  const ownerDbIds = new Set(ownerDatabases.map(db => db.id))
  const rowsByDb = new Map<string, TreeNode[]>()
  for (const db of ownerDatabases) rowsByDb.set(db.id, [])
  const regular: TreeNode[] = []
  for (const child of rawChildren) {
    const dbId = child.rowPage?.databaseId
    if (dbId && ownerDbIds.has(dbId)) {
      rowsByDb.get(dbId)!.push(child)
    } else {
      regular.push(child)
    }
  }
  const dbNodes: DocumentDatabaseGroupNode[] = ownerDatabases.map(db => ({
    name: db.title,
    path: dbGroupPath(ownerTarget, db.id),
    type: 'dir',
    children: rowsByDb.get(db.id) ?? [],
    databaseGroup: {
      id: db.id,
      title: db.title,
      kind: db.kind,
      ownerPath,
      ownerTarget,
    },
  }))
  return { dbNodes, regular, children: [...dbNodes, ...regular] }
}

/** Find the virtual DB group path containing a child row page, if any. */
export function dbGroupPathForChild(
  ownerTarget: string,
  child: TreeNode | undefined,
  ownerDatabases: readonly TreeDatabase[],
): string | null {
  const dbId = child?.rowPage?.databaseId
  if (!dbId || !ownerDatabases.some(db => db.id === dbId)) return null
  return dbGroupPath(ownerTarget, dbId)
}
