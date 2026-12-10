import test from 'node:test'
import assert from 'node:assert/strict'
import { quotaWindows, shortestQuota } from '../shared/agent-quota.ts'

test('Codex selects shortest returned window, including weekly-only Pro and arbitrary primary ordering', () => {
  const weekly = { usedPercent: 72, windowDurationMins: 10080 }
  assert.equal(shortestQuota(quotaWindows('codex', { rateLimits: { primary: weekly } }))?.remainingPercent, 28)
  const windows = quotaWindows('codex', { rateLimits: { primary: weekly, secondary: { usedPercent: 30, windowDurationMins: 300 } }, rateLimitsByLimitId: { other: { primary: { usedPercent: 99, windowDurationMins: 1 } } } })
  assert.equal(shortestQuota(windows)?.remainingPercent, 70)
  assert.equal(shortestQuota(windows)?.windowMinutes, 300)
})

test('Kimi normalized CLI windows select 5h before weekly; zero and malformed limits stay unknown', () => {
  const windows = quotaWindows('kimi', { kind: 'ok', summary: { used: 72, limit: 100, window: { duration: 1, unit: 'week' } }, limits: [{ used: 8, limit: 10, window: { duration: 5, unit: 'hour' } }] })
  assert.equal(shortestQuota(windows)?.remainingPercent, 20)
  assert.deepEqual(quotaWindows('kimi', { kind: 'ok', limits: [{ used: 0, limit: 0, window: { duration: 5, unit: 'hour' } }] }), [])
  assert.deepEqual(quotaWindows('kimi', { kind: 'error', summary: { used: 1, limit: 10, window: { duration: 1, unit: 'week' } } }), [])
})

test('Claude structured CLI usage supports independently missing windows and does not confuse utilization units', () => {
  const windows = quotaWindows('claude', { rate_limits: { five_hour: { utilization: 0.5 }, seven_day: { utilization: 72 } } })
  assert.equal(shortestQuota(windows)?.remainingPercent, 99.5)
  assert.equal(shortestQuota(quotaWindows('claude', { rate_limits: { five_hour: null, seven_day: { utilization: 72 } } }))?.remainingPercent, 28)
})

test('unknown is distinct from empty/full; invalid fields and expired resets never invent headroom', () => {
  assert.equal(shortestQuota([]), null)
  const windows = quotaWindows('codex', { rateLimits: { primary: { usedPercent: 110, windowDurationMins: 300 }, secondary: { usedPercent: 0, windowDurationMins: 10080 } } })
  assert.equal(shortestQuota(windows)?.remainingPercent, 0)
  assert.equal(shortestQuota(quotaWindows('codex', { rateLimits: { primary: { usedPercent: 0, windowDurationMins: 300, resetsAt: 1 } } })), null)
  for (const usedPercent of [null, '72', NaN, Infinity, -1]) assert.deepEqual(quotaWindows('codex', { rateLimits: { primary: { usedPercent, windowDurationMins: 300 } } }), [])
})

test('full quota list includes additional Codex buckets and Claude model windows without changing the summary', () => {
  const codex = quotaWindows('codex', { rateLimits: { limitId: 'codex', primary: { usedPercent: 72, windowDurationMins: 10080 } }, rateLimitsByLimitId: {
    codex: { primary: { usedPercent: 72, windowDurationMins: 10080 } }, other: { limitName: 'Other model', primary: { usedPercent: 90, windowDurationMins: 300 } },
  } })
  assert.equal(codex.length, 2)
  assert.equal(codex[1].name, 'Other model')
  assert.equal(shortestQuota(codex)?.remainingPercent, 28)
  const claude = quotaWindows('claude', { rate_limits: { seven_day: { utilization: 72 }, seven_day_opus: { utilization: 95 }, seven_day_fable: { utilization: 25 } } })
  assert.equal(claude.length, 3)
  assert.equal(claude[1].name, 'Opus')
  assert.equal(claude[2].name, 'fable')
  assert.equal(shortestQuota(claude)?.remainingPercent, 28)
})

test('Antigravity CLI usage groups summarize only the selected model group and skip disabled buckets', () => {
  const usage = { groups: [
    { name: 'Gemini Models', description: 'Models within this group: Gemini 4 Neon, Gemini 4 Carbon, Orchestrator (Neon)', buckets: [
      { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0, reset_time: '2099-12-14T12:16:49Z' },
      { id: 'gemini-5h', window: '5h', disabled: true, remaining_fraction: 1 },
    ] },
    { name: 'Claude and GPT models', description: 'Models within this group: Claude Opus 5.5, Claude Sonnet 5.5.', buckets: [
      { id: '3p-weekly', window: 'weekly', remaining_fraction: 0.93 },
      { id: '3p-5h', window: '5h', remaining_fraction: 0.425 },
      { id: 'bad', window: 'fortnight', remaining_fraction: 0.5 },
      { id: 'bad', window: '5h', remaining_fraction: 1.2 },
    ] },
  ] }
  const windows = quotaWindows('antigravity', usage)
  assert.deepEqual(windows.map(row => [row.name, row.windowMinutes, row.remainingPercent]), [['Gemini Models', 10080, 0], ['Claude and GPT models', 10080, 93], ['Claude and GPT models', 300, 42.5]])
  assert.deepEqual(windows[1].models, ['Claude Opus 5.5', 'Claude Sonnet 5.5'])
  assert.equal(shortestQuota(windows, Date.now(), 'Gemini 4 Neon')?.remainingPercent, 0, 'a weekly-exhausted group stays exhausted')
  assert.equal(shortestQuota(windows, Date.now(), 'Gemini 4 Neon (High)')?.remainingPercent, 0, 'effort variants match their base model')
  assert.equal(shortestQuota(windows, Date.now(), 'Orchestrator (Neon)')?.name, 'Gemini Models')
  assert.equal(shortestQuota(windows, Date.now(), 'Claude Sonnet 5.5')?.remainingPercent, 42.5)
  assert.equal(shortestQuota(windows), null, 'an unknown model never borrows another group')
  assert.equal(shortestQuota(windows, Date.now(), 'Gemini 4'), null)
  assert.equal(shortestQuota(quotaWindows('antigravity', { groups: [{ name: 'All', buckets: [{ window: '5h', remaining_fraction: 0.5 }] }] }))?.remainingPercent, 50, 'groups without a model list summarize normally')
})
