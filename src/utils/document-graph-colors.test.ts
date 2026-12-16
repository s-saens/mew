import test from 'node:test'
import assert from 'node:assert/strict'
import { documentGraphColorGroups, documentGraphGroupColor, GRAPH_GROUP_COLORS } from './document-graph-colors.ts'

test('colour groups rank folders by size, cap depth and leave small folders neutral', () => {
  const paths = ['.mew/docs/decisions/a.md', '.mew/docs/decisions/b.md', '.mew/docs/features/x/c.md', '.mew/docs/features/y/d.md', '.mew/docs/features/e.md', 'README.md']
  assert.deepEqual(documentGraphColorGroups(paths), [1, 1, 0, 0, 0, 2])
  const many = Array.from({ length: GRAPH_GROUP_COLORS + 1 }, (_, i) => `folder-${i}/doc.md`)
  assert.equal(documentGraphColorGroups(many).filter(group => group < 0).length, 1)
  assert.equal(documentGraphGroupColor(-1, '#999'), '#999')
  assert.notEqual(documentGraphGroupColor(0, '#999'), documentGraphGroupColor(1, '#999'))
})
