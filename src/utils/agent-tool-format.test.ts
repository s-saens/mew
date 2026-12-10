import test from 'node:test'
import assert from 'node:assert/strict'
import { formatToolRow, formatWorkspacePath, resolveToolKind, summarizeWorkDetails, summaryBreakdownParts } from './agent-tool-format.ts'
import type { InnerItem, PlanEntry, ToolEntry } from './agentFold.ts'

test('formats generic Antigravity tool calls with rich display metadata and workspace-relative paths', () => {
  const readTool: ToolEntry = {
    id: 'tc-read',
    title: 'Running view_file',
    status: 'completed',
    kind: 'read',
    display: {
      summary: 'Read AgentPanel work details',
      path: '/workspace/mew/src/components/AgentPanel.tsx',
      line: 5060,
      endLine: 5150,
    },
  }
  assert.deepEqual(formatToolRow(readTool, '/workspace/mew'), {
    kind: 'read',
    label: 'Read AgentPanel work details',
    mono: false,
    pathText: 'src/components/AgentPanel.tsx:5060-5150',
    fullPath: '/workspace/mew/src/components/AgentPanel.tsx',
    openablePath: 'src/components/AgentPanel.tsx',
  })

  const fallbackRead: ToolEntry = {
    id: 'tc-read-plain',
    title: 'Running view_file',
    status: 'in_progress',
    kind: 'read',
    display: { path: '/workspace/mew/README.md', line: 12 },
  }
  const formattedFallback = formatToolRow(fallbackRead, '/workspace/mew')
  assert.equal(formattedFallback.kind, 'read')
  assert.equal(formattedFallback.label, '읽기')
  assert.equal(formattedFallback.pathText, 'README.md:12')
  assert.equal(formattedFallback.openablePath, 'README.md')

  const editTool: ToolEntry = {
    id: 'tc-edit',
    title: 'Running replace_file_content',
    status: 'completed',
    kind: 'edit',
    display: {
      summary: 'Wire AgentWorkDetails component',
      path: '/workspace/mew/src/components/AgentPanel.tsx',
      diff: { added: 18, removed: 36 },
    },
  }
  assert.deepEqual(formatToolRow(editTool, '/workspace/mew'), {
    kind: 'edit',
    label: 'Wire AgentWorkDetails component',
    mono: false,
    pathText: 'src/components/AgentPanel.tsx',
    fullPath: '/workspace/mew/src/components/AgentPanel.tsx',
    openablePath: 'src/components/AgentPanel.tsx',
    diff: { added: 18, removed: 36 },
  })
})

test('formats Codex shell commands, non-zero exit codes, and external paths cleanly while keeping normal titles verbatim', () => {
  const shellTool: ToolEntry = {
    id: 'tc-sh',
    title: '/usr/bin/zsh -lc "npm run test && echo done"',
    status: 'failed',
    kind: 'execute',
    display: {
      command: 'npm run test && echo done',
      exitCode: 1,
    },
  }
  assert.deepEqual(formatToolRow(shellTool, '/workspace/mew'), {
    kind: 'execute',
    label: 'npm run test && echo done',
    mono: true,
    exitCode: 1,
  })

  const verbatimTool: ToolEntry = {
    id: 'tc-verbatim',
    title: 'Inspect renderer',
    status: 'completed',
  }
  assert.deepEqual(formatToolRow(verbatimTool, '/workspace/mew'), {
    kind: 'other',
    label: 'Inspect renderer',
    mono: false,
  })

  assert.deepEqual(formatWorkspacePath('/Users/alice/.config/deep/nested/file.json', '/workspace/mew'), {
    display: '…/deep/nested/file.json',
    relPath: null,
  })
  assert.equal(resolveToolKind({ id: 'w1', title: 'Running search_web', status: 'completed' }), 'fetch')
})

test('summarizes counts, aggregate diffs, plan progress, and compact live tool slice', () => {
  const details: InnerItem[] = [
    { key: 't1', kind: 'thought', text: 'Checking existing architecture' },
    {
      key: 'g1',
      kind: 'tool_group',
      tools: [
        { id: '1', title: 'Running view_file', status: 'completed', kind: 'read', display: { path: '/w/a.ts' } },
        { id: '2', title: 'Running grep_search', status: 'completed', kind: 'search', display: { query: 'AgentPanel' } },
        { id: '3', title: 'Running edit_file', status: 'completed', kind: 'edit', display: { diff: { added: 10, removed: 4 } } },
        { id: '4', title: 'Running edit_file', status: 'failed', kind: 'edit', display: { diff: { added: 2, removed: 1 } } },
        { id: '5', title: 'Running run_command', status: 'in_progress', kind: 'execute', display: { command: 'npm run build' } },
      ],
    },
  ]
  const plan: PlanEntry[] = [
    { content: 'Inspect payloads', status: 'completed' },
    { content: 'Implement UI', status: 'in_progress' },
    { content: 'Run tests', status: 'pending' },
  ]
  const summary = summarizeWorkDetails(details, plan)
  assert.equal(summary.totalTools, 5)
  assert.equal(summary.completedTools, 3)
  assert.equal(summary.failedTools, 1)
  assert.equal(summary.runningTools, 1)
  assert.deepEqual(summary.counts, { read: 1, search: 1, edit: 2, execute: 1, other: 0 })
  assert.deepEqual(summary.diff, { added: 12, removed: 5 })
  assert.equal(summary.planTotal, 3)
  assert.equal(summary.planDone, 1)
  assert.deepEqual(summary.progress, { done: 1, total: 3 })
  assert.equal(summary.hiddenTools, 1)
  assert.deepEqual(summary.liveTools.map(tool => tool.id), ['2', '3', '4', '5'])
  assert.deepEqual(summaryBreakdownParts(summary), ['읽기 1', '검색 1', '수정 2', '실행 1'])
})
