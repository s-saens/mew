import assert from 'node:assert/strict'
import test from 'node:test'
import { adjacentGitWorkbenchTab } from './git-workbench-navigation.ts'

test('Git tabs move in displayed order, wrap, and leave detail views open', () => {
  assert.equal(adjacentGitWorkbenchTab({ kind: 'graph' }, 1), 'changes')
  assert.equal(adjacentGitWorkbenchTab({ kind: 'pulls' }, 1), 'graph')
  assert.equal(adjacentGitWorkbenchTab({ kind: 'graph' }, -1), 'pulls')
  assert.equal(adjacentGitWorkbenchTab({ kind: 'changes' }, 0), null)
  assert.equal(adjacentGitWorkbenchTab({ kind: 'commit', hash: 'a' }, 1), null)
  assert.equal(adjacentGitWorkbenchTab({ kind: 'pull-create' }, -1), null)
})
