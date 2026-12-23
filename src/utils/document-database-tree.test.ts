import test from 'node:test'
import assert from 'node:assert/strict'
import type { TreeNode } from '../api/client'
import {
  dbGroupPath,
  dbGroupPathForChild,
  isDatabaseGroupNode,
  isDbGroupPath,
  partitionDocumentChildren,
  resolveOwnerDatabases,
} from './document-database-tree.ts'

test('groups owned DB row pages under virtual DB nodes while keeping regular and moved pages outside', () => {
  const diaryDb = { id: 'db-diary', title: 'Diary', kind: 'managed' as const }
  const tasksDb = { id: 'db-tasks', title: 'Empty Tasks', kind: 'managed' as const }
  const children: TreeNode[] = [
    { name: 'LIFEDICTIONARY.md', path: 'Diary/LIFEDICTIONARY.md', type: 'file' },
    { name: 'MY LIFE.md', path: 'Diary/MY LIFE.md', type: 'file', rowPage: { path: 'Diary/MY LIFE.md', title: 'MY LIFE', databaseId: 'db-diary', rowId: 'r1' } },
    { name: 'Moved.md', path: 'Diary/Moved.md', type: 'file', rowPage: { path: 'Diary/Moved.md', title: 'Moved', databaseId: 'db-other', rowId: 'r9' } },
    { name: 'Schedule.md', path: 'Diary/Schedule.md', type: 'file' },
  ]

  const result = partitionDocumentChildren('Diary', 'Diary/_Diary.md', children, [diaryDb, tasksDb])
  assert.equal(result.dbNodes.length, 2)
  assert.equal(isDatabaseGroupNode(result.dbNodes[0]), true)
  assert.equal(result.dbNodes[0].path, dbGroupPath('Diary', 'db-diary'))
  assert.equal(isDbGroupPath(result.dbNodes[0].path), true)
  assert.deepEqual(result.dbNodes[0].children?.map(n => n.name), ['MY LIFE.md'])
  assert.equal(result.dbNodes[0].databaseGroup.ownerPath, 'Diary/_Diary.md')
  assert.deepEqual(result.dbNodes[1].children, [])
  assert.deepEqual(result.regular.map(n => n.name), ['LIFEDICTIONARY.md', 'Moved.md', 'Schedule.md'])
  assert.deepEqual(result.children.map(n => n.name), ['Diary', 'Empty Tasks', 'LIFEDICTIONARY.md', 'Moved.md', 'Schedule.md'])
})

test('prefers representative DB list when present and falls back to node DB list', () => {
  const fromNode = [{ id: 'db-1', title: 'Old' }]
  const fromRep = [{ id: 'db-1', title: 'New' }, { id: 'db-2', title: 'Extra' }]
  assert.deepEqual(resolveOwnerDatabases(fromRep, fromNode), fromRep)
  assert.deepEqual(resolveOwnerDatabases(undefined, fromNode), fromNode)
  assert.deepEqual(resolveOwnerDatabases(undefined, undefined), [])
})

test('finds the DB group path only for rows belonging to an owned DB', () => {
  const dbs = [{ id: 'db-diary', title: 'Diary' }]
  const owned: TreeNode = { name: 'a.md', path: 'Diary/a.md', type: 'file', rowPage: { path: 'Diary/a.md', title: 'A', databaseId: 'db-diary', rowId: 'r1' } }
  const moved: TreeNode = { name: 'b.md', path: 'Diary/b.md', type: 'file', rowPage: { path: 'Diary/b.md', title: 'B', databaseId: 'db-foreign', rowId: 'r2' } }
  assert.equal(dbGroupPathForChild('Diary', owned, dbs), dbGroupPath('Diary', 'db-diary'))
  assert.equal(dbGroupPathForChild('Diary', moved, dbs), null)
})
