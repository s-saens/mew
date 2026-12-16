import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-acp-resilience-'))
process.env.MEW_DATA_DIR = path.join(root, 'data')
process.env.MEW_WORKSPACE = root

const { AgentSession } = await import('./agentAcp.ts')
const { splitCodexModelId, splitModelVariant, modelVariantId, panelModelState, claudeModelName } = await import('../shared/codex-models.ts')
const { agentDisplayEvent } = await import('../shared/agent-display.ts')
type AgentEvent = import('./agentAcp.ts').AgentEvent

test.after(() => fs.rmSync(root, { recursive: true, force: true }))

test('shared model and display parsers survive malformed upstream shapes without throwing', () => {
  assert.deepEqual(splitCodexModelId(null as unknown as string), { model: '', effort: null })
  assert.deepEqual(splitCodexModelId(123 as unknown as string), { model: '', effort: null })
  assert.deepEqual(splitModelVariant('antigravity', undefined as unknown as string, null as unknown as []), { model: '', effort: null })
  assert.equal(modelVariantId('antigravity', [{ modelId: 123 as unknown as string, name: null as unknown as string }], 'gemini', 'high'), undefined)
  assert.equal(panelModelState('codex', null), null)
  assert.deepEqual(panelModelState('codex', {
    currentModelId: null as unknown as string,
    availableModels: [null as never, { modelId: 123 as unknown as string, name: 'bad' }],
  }), {
    currentModelId: '',
    availableModels: [],
  })
  assert.equal(claudeModelName(undefined as unknown as string, undefined), '')

  assert.equal(agentDisplayEvent(null as never), null)
  const malformedUpdate = { type: 'update', update: { sessionUpdate: 'tool_call', content: [null, { broken: true }] } } as never
  assert.doesNotThrow(() => agentDisplayEvent(malformedUpdate))
})

test('AgentSession survives malformed sessionUpdate/configOptions payloads, falls back on setModel, and preserves Antigravity native thought_level', async (t) => {
  const fixture = path.join(root, 'drift-agent.mjs')
  fs.writeFileSync(fixture, `
import { AgentSideConnection, ndJsonStream, PROTOCOL_VERSION } from ${JSON.stringify(import.meta.resolve('@agentclientprotocol/sdk'))};
import { Readable, Writable } from 'node:stream';

const calls = [];
new AgentSideConnection(conn => ({
  initialize: async () => ({
    protocolVersion: PROTOCOL_VERSION,
    agentCapabilities: { loadSession: true },
  }),
  newSession: async () => ({
    sessionId: 'drift-session-1',
    models: {
      currentModelId: 'gemini-3-pro (high)',
      availableModels: [
        { modelId: 'gemini-3-pro (low)', name: 'Gemini 3 Pro (Low)' },
        { modelId: 'gemini-3-pro (high)', name: 'Gemini 3 Pro (High)' },
        { modelId: null, name: 'corrupted-entry' },
      ],
    },
    modes: {
      currentModeId: 'default',
      availableModes: [
        { id: 'default', name: 'Default' },
        { id: 'auto', name: 'Auto' },
        { id: 42, name: 'corrupted-mode' },
      ],
    },
    configOptions: [
      null,
      { id: 'broken-no-options', type: 'select', category: 'thought_level', currentValue: 'high', options: 'not-an-array' },
      {
        id: 'model',
        type: 'select',
        category: 'model',
        currentValue: 'gemini-3-pro (high)',
        options: [
          {
            group: 'Gemini',
            options: [
              { value: 'gemini-3-pro (low)', name: 'Gemini 3 Pro (Low)' },
              { value: 'gemini-3-pro (high)', name: 'Gemini 3 Pro (High)' },
              { value: null, name: 'corrupt-option' },
            ],
          },
        ],
      },
      {
        id: 'thought_level',
        type: 'select',
        category: 'thought_level',
        currentValue: 'medium',
        options: [
          { value: 'low', name: 'Low' },
          { value: 'medium', name: 'Medium' },
          { value: 'high', name: 'High' },
        ],
      },
    ],
  }),
  setSessionConfigOption: async (params) => {
    calls.push(['config', params.configId, params.value]);
    if (params.configId === 'model') throw new Error('config option model rejected by upstream');
    return { configOptions: undefined };
  },
  unstable_setSessionModel: async (params) => {
    calls.push(['legacy_model', params.modelId]);
    return {};
  },
  setSessionMode: async (params) => {
    calls.push(['mode', params.modeId]);
    return {};
  },
  prompt: async () => {
    // Emit malformed and unknown updates that an independently upgraded adapter might introduce.
    await conn.sessionUpdate({ sessionId: 'drift-session-1', update: null });
    await conn.sessionUpdate({ sessionId: 'drift-session-1', update: { sessionUpdate: 'agent_message_chunk', content: null } });
    await conn.sessionUpdate({ sessionId: 'drift-session-1', update: { sessionUpdate: 'config_option_update', configOptions: 'unexpected-string' } });
    await conn.sessionUpdate({ sessionId: 'drift-session-1', update: { sessionUpdate: 'future_unknown_event', payload: { nested: 1 } } });
    await conn.sessionUpdate({ sessionId: 'drift-session-1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'still alive: ' + JSON.stringify(calls) } } });
    return { stopReason: 'end_turn' };
  },
  cancel: async () => {},
}), ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));
`)

  const session = await AgentSession.start('antigravity', { cmd: process.execPath, args: [fixture] }, root)
  t.after(() => session.disposeAndWait())
  const events: AgentEvent[] = [...session.snapshot()]
  session.attach((event) => events.push(event))

  // Native ACP thought_level must be preserved instead of being overwritten by MODEL_EFFORT_CONFIG_ID.
  const thinkingEvent = [...events].reverse().find((event): event is Extract<AgentEvent, { type: 'thinking' }> => event.type === 'thinking')
  assert.equal(thinkingEvent?.thinking?.configId, 'thought_level')
  assert.equal(thinkingEvent?.thinking?.currentValue, 'medium')

  // Corrupted model entries are filtered out cleanly.
  const modelsEvent = [...events].reverse().find((event): event is Extract<AgentEvent, { type: 'models' }> => event.type === 'models')
  assert.deepEqual(modelsEvent?.models.availableModels.map(m => m.modelId), ['gemini-3-pro (low)', 'gemini-3-pro (high)'])

  // setModel falls back from rejected setSessionConfigOption to unstable_setSessionModel.
  await session.setModel('gemini-3-pro (low)')
  // setThinking handles undefined configOptions in response by keeping the requested value.
  await session.setThinking('thought_level', 'high')
  const afterThinking = [...events].reverse().find((event): event is Extract<AgentEvent, { type: 'thinking' }> => event.type === 'thinking')
  assert.equal(afterThinking?.thinking?.currentValue, 'high')

  // Prompt still succeeds even after malformed sessionUpdate notifications.
  session.prompt('ping', 'ping')
  const deadline = Date.now() + 10_000
  while (session.busy && Date.now() < deadline) await new Promise(r => setTimeout(r, 25))
  assert.equal(session.busy, false)

  const reply = events
    .filter((event): event is Extract<AgentEvent, { type: 'update' }> => event.type === 'update')
    .map((event) => event.update as { sessionUpdate?: string; content?: { type?: string; text?: string } })
    .filter((update) => update?.sessionUpdate === 'agent_message_chunk' && update.content?.type === 'text' && typeof update.content.text === 'string')
    .map((update) => update.content!.text!)
    .join('')

  assert.match(reply, /still alive:/)
  assert.match(reply, /\["config","model","gemini-3-pro \(low\)"\]/)
  assert.match(reply, /\["legacy_model","gemini-3-pro \(low\)"\]/)
})
