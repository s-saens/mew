import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import express from 'express'
import { simpleGit } from 'simple-git'
import { createTmuxManager } from '@mew/tmux-term/server'
import type { AgentEvent } from './agentAcp.ts'
import type { GitAiCommitJob } from '../shared/git-ai-commit.ts'

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-git-ai-'))
process.env.MEW_DATA_DIR = path.join(temp, 'data')
process.env.MEW_WORKSPACE = temp
const { GitAiCommitStore, captureCommitChanges, validateCommitSelection } = await import('./git-ai-commit.ts')
const { runAutomaticCommit } = await import('./git-ai-commit-runner.ts')
const { createGitAiCommitRouter } = await import('./git-ai-commit-routes.ts')
const { ensureCommitSkill } = await import('./mew-skills.ts')
const { setFeature } = await import('./access-policy.ts')
const { gitConnections } = await import('./git-connections.ts')
const { agentGuidanceSettings, readAgentGuidance, updateAgentGuidance } = await import('./agent-guidance.ts')
const { runWithAgentAccount } = await import('./agent-account-settings.ts')
const { guidanceOptions } = await import('../shared/agent-guidance.ts')
const { workspaceContext } = await import('./paths.ts')
const owner = 'git-ai@example.test'
const { upsertUser } = await import('./auth.ts')
upsertUser(owner, { role: 'owner', hash: '', mustChangePassword: false, createdAt: 1, passwordChangedAt: 0 })
const commitSkillPath = ensureCommitSkill()
const preset = { runtime: 'codex', modelId: 'selected-model' }
after(() => fs.rmSync(temp, { recursive: true, force: true }))

async function fixture() {
  gitConnections.set(owner, {
    provider: 'github',
    host: 'github.com',
    login: 'alice',
    identity: { name: 'Alice', email: '123+alice@users.noreply.github.com' },
    accessToken: 'test-token',
  })
  const cwd = fs.mkdtempSync(path.join(temp, 'repo-'))
  const git = simpleGit(cwd)
  await git.init()
  await git.addConfig('user.name', 'Test')
  await git.addConfig('user.email', owner)
  fs.writeFileSync(path.join(cwd, 'file.txt'), 'before\n')
  await git.add('-A')
  await git.commit('initial')
  fs.writeFileSync(path.join(cwd, 'file.txt'), 'after\n')
  fs.writeFileSync(path.join(cwd, 'new.txt'), 'new file\n')
  const manager = createTmuxManager({ cwd })
  let launches = 0
  manager.startCommand = async () => { launches++ }
  manager.list = async () => []
  const store = new GitAiCommitStore(manager, path.join(temp, 'jobs'))
  return { cwd, git, store, manager, launches: () => launches }
}

test('AI commit prompt invokes /commit with the enabled skill, selected files, and snapshotted commit language without embedding diffs', async () => {
  const { cwd, store } = await fixture()
  fs.writeFileSync(path.join(cwd, 'file.txt'), 'SECRET_DIFF_BODY_SHOULD_NOT_BE_INLINED\n')
  const setLanguage = (value: string, account = owner, key: 'commitLanguage' | 'language' = 'commitLanguage') => runWithAgentAccount(account, () => {
    const state = agentGuidanceSettings()
    updateAgentGuidance({ key, value, revision: state.revision })
  })
  const readPrompt = async (locale?: string) => {
    const job = await store.start(owner, cwd, crypto.randomUUID(), preset, ['file.txt'], locale)
    const directory = store.directory(owner, cwd, job.id)
    const input = JSON.parse(fs.readFileSync(path.join(directory, 'input.json'), 'utf8')) as { prompt: string }
    fs.writeFileSync(path.join(directory, 'state.json'), JSON.stringify({ ...job, state: 'cancelled' }))
    return input.prompt
  }
  const initial = await readPrompt('ko')
  assert.ok(initial.includes('/commit'))
  assert.ok(initial.includes('<mew-selected-skills'))
  assert.ok(initial.includes(commitSkillPath))
  assert.ok(initial.includes('"file.txt"'))
  assert.ok(!initial.includes('SECRET_DIFF_BODY_SHOULD_NOT_BE_INLINED'))
  assert.ok(initial.includes(guidanceOptions.commitLanguage.en))

  setLanguage('ja', 'another-commit-account@example.test')
  setLanguage('mew')
  let text = await readPrompt('zh-CN')
  assert.ok(text.includes(guidanceOptions.commitLanguage.zh))
  setLanguage('agent')
  setLanguage('ko', owner, 'language')
  text = await readPrompt('ja')
  assert.ok(text.includes(guidanceOptions.commitLanguage.ko))
  setLanguage('en')
  setLanguage('inherit', owner, 'language')
})

test('agent-follow commit prompts preserve custom response language for the owner during execution', async () => {
  const { cwd, store } = await fixture()
  runWithAgentAccount(owner, () => {
    let state = agentGuidanceSettings()
    state = updateAgentGuidance({ key: 'commitLanguage', value: 'agent', revision: state.revision })
    state = updateAgentGuidance({ key: 'language', value: 'ja', revision: state.revision })
    fs.writeFileSync(state.path, state.content.replace(guidanceOptions.language.ja, 'Always respond in Japanese.'))
  })
  const job = await store.start(owner, cwd, crypto.randomUUID(), preset, ['file.txt'])
  const directory = store.directory(owner, cwd, job.id)
  runWithAgentAccount(owner, () => {
    let state = agentGuidanceSettings()
    state = updateAgentGuidance({ key: 'commitLanguage', value: 'ko', revision: state.revision })
    state = updateAgentGuidance({ key: 'language', value: 'en', revision: state.revision })
  })
  let sawJapanese = false
  await runAutomaticCommit(directory, async () => ({
    attach: () => () => {},
    setModel: async () => {},
    runOnce: async () => {
      runWithAgentAccount(owner, () => {
        sawJapanese = readAgentGuidance().includes('Always respond in Japanese.')
      })
      return 'end_turn'
    },
    answerPermission: () => {},
    cancel: () => {},
    disposeAndWait: async () => {},
  }))
  assert.equal(sawJapanese, true)
  runWithAgentAccount(owner, () => {
    let state = agentGuidanceSettings()
    state = updateAgentGuidance({ key: 'commitLanguage', value: 'en', revision: state.revision })
    updateAgentGuidance({ key: 'language', value: 'inherit', revision: state.revision })
  })
})

test('validateCommitSelection checks repo state and selected files without mutating the index', async () => {
  const { cwd, git } = await fixture()
  await git.add('file.txt')
  const indexBefore = await git.raw(['ls-files', '--stage'])
  const selected = await validateCommitSelection(cwd, ['new.txt'])
  assert.deepEqual(selected.files, ['new.txt'])
  assert.ok(selected.head.length >= 7)
  assert.equal(await git.raw(['ls-files', '--stage']), indexBefore)
  await assert.rejects(validateCommitSelection(cwd, []), /선택/)
  await assert.rejects(validateCommitSelection(cwd, ['missing.txt']), /달라졌습니다/)

  const unborn = fs.mkdtempSync(path.join(temp, 'unborn-'))
  await simpleGit(unborn).init()
  fs.writeFileSync(path.join(unborn, 'first.txt'), 'hi\n')
  const first = await validateCommitSelection(unborn, ['first.txt'])
  assert.equal(first.head, '')
  assert.deepEqual(first.files, ['first.txt'])

  // captureCommitChanges remains available for git-change-intent
  const snapshot = await captureCommitChanges(cwd, ['new.txt'], false)
  assert.deepEqual(snapshot.files, ['new.txt'])
})

test('runAutomaticCommit runs one session with workspace context, auto-approves permissions, merges structured events, and collects created commits', async () => {
  const { cwd, git, store } = await fixture()
  fs.writeFileSync(path.join(cwd, '공백 파일.txt'), 'unicode\n')
  const job = await store.start(owner, cwd, crypto.randomUUID(), {
    runtime: 'codex',
    modelId: 'alpha[high]',
    thinkingId: 'high',
    thinkingConfigId: 'reasoning',
  }, ['file.txt', '공백 파일.txt'])
  const directory = store.directory(owner, cwd, job.id)

  let fullAccess = false
  let setModelId = ''
  let setThinkingArgs: string[] = []
  let startedAccount: string | null | undefined
  let startedRoot: string | undefined
  const answers: (string | null)[] = []
  let disposed = false
  let sessions = 0

  await runAutomaticCommit(directory, async () => {
    sessions++
    startedAccount = workspaceContext.getStore()?.account
    startedRoot = workspaceContext.getStore()?.root
    let listener: ((event: AgentEvent) => void) | undefined
    return {
      attach: fn => { listener = fn; return () => { listener = undefined } },
      useFullAccess: async () => { fullAccess = true },
      setModel: async id => { setModelId = id },
      setThinking: async (cfg, val) => { setThinkingArgs = [cfg, val] },
      answerPermission: (_id, opt) => { answers.push(opt) },
      runOnce: async () => {
        listener?.({ type: 'permission', id: 'p1', toolCall: { title: 'git status' }, options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }, { optionId: 'deny', name: 'Deny', kind: 'reject_once' }] } as AgentEvent)
        listener?.({ type: 'permission', id: 'p2', toolCall: { title: 'blocked' }, options: [{ optionId: 'deny', name: 'Deny', kind: 'reject_once' }] } as AgentEvent)
        listener?.({ type: 'update', update: { sessionUpdate: 'tool_call', toolCallId: 'mcp_startup.1', title: 'ignore me', status: 'in_progress' } } as AgentEvent)
        listener?.({ type: 'update', update: { sessionUpdate: 'plan', entries: [{ content: 'Check diff', status: 'in_progress' }] } } as AgentEvent)
        listener?.({ type: 'update', update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Part 1 ' } } } as AgentEvent)
        listener?.({ type: 'update', update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Part 2' } } } as AgentEvent)
        listener?.({ type: 'update', update: { sessionUpdate: 'tool_call', toolCallId: 't1', title: 'git diff', status: 'in_progress', kind: 'execute', rawInput: { command: 'git diff' } } } as AgentEvent)
        listener?.({ type: 'update', update: { sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'completed', rawOutput: { exitCode: 0 } } } as AgentEvent)
        await git.add(['--', 'file.txt'])
        await git.commit(['feat: update file', 'body line'])
        await git.add(['--', '공백 파일.txt'])
        await git.commit('chore: add unicode file')
        listener?.({ type: 'update', update: { sessionUpdate: 'plan', entries: [{ content: 'Check diff', status: 'completed' }] } } as AgentEvent)
        listener?.({ type: 'update', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'All ' } } } as AgentEvent)
        listener?.({ type: 'update', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'done.' } } } as AgentEvent)
        return 'end_turn'
      },
      cancel: () => {},
      disposeAndWait: async () => { disposed = true },
    }
  })

  const done = store.read(owner, cwd, job.id) as GitAiCommitJob
  assert.equal(sessions, 1)
  assert.equal(fullAccess, true)
  assert.equal(setModelId, 'alpha[high]')
  assert.deepEqual(setThinkingArgs, ['reasoning', 'high'])
  assert.equal(startedAccount, owner)
  assert.equal(startedRoot, cwd)
  assert.deepEqual(answers, ['allow', null])
  assert.equal(disposed, true)
  assert.equal(done.state, 'completed')
  assert.equal(done.runtime, 'codex')
  assert.equal(done.result?.commits.length, 2)
  assert.equal(done.result?.commits[0].title, 'feat: update file')
  assert.equal(done.result?.commits[0].description, 'body line')
  assert.deepEqual(done.result?.commits[0].files, ['file.txt'])
  assert.equal(done.result?.commits[1].title, 'chore: add unicode file')
  assert.deepEqual(done.result?.commits[1].files, ['공백 파일.txt'])
  // Verify mcp_startup ignored, chunks merged, tool_call_update folded into tool_call, plan replaced
  const events = done.events ?? []
  assert.equal(events.filter(e => e.type === 'update' && e.update.sessionUpdate === 'plan').length, 1)
  assert.equal(events.filter(e => e.type === 'update' && e.update.sessionUpdate === 'tool_call').length, 1)
  const tool = events.find(e => e.type === 'update' && e.update.sessionUpdate === 'tool_call')!
  assert.equal(tool.type === 'update' && tool.update.sessionUpdate === 'tool_call' ? tool.update.status : '', 'completed')
  assert.equal('rawInput' in (tool.type === 'update' ? tool.update : {}), false)
  const thought = events.find(e => e.type === 'update' && e.update.sessionUpdate === 'agent_thought_chunk')!
  assert.equal(thought.type === 'update' && thought.update.sessionUpdate === 'agent_thought_chunk' ? thought.update.content.text : '', 'Part 1 Part 2')
  const msg = events.find(e => e.type === 'update' && e.update.sessionUpdate === 'agent_message_chunk')!
  assert.equal(msg.type === 'update' && msg.update.sessionUpdate === 'agent_message_chunk' ? msg.update.content.text : '', 'All done.')
  assert.equal(fs.existsSync(path.join(directory, 'input.json')), false)
})

test('cancellation preserves already-created commits and stop during initialize skips runOnce', async () => {
  const { cwd, git, store } = await fixture()
  const job = await store.start(owner, cwd, crypto.randomUUID(), preset, ['file.txt', 'new.txt'])
  const directory = store.directory(owner, cwd, job.id)
  let cancelled = false
  await runAutomaticCommit(directory, async () => ({
    attach: () => () => {},
    setModel: async () => {},
    answerPermission: () => {},
    cancel: () => { cancelled = true },
    disposeAndWait: async () => {},
    runOnce: async () => {
      await git.add(['--', 'file.txt'])
      await git.commit('feat: first commit before cancel')
      store.stop(owner, cwd, job.id)
      await new Promise<never>(() => {})
      return 'end_turn'
    },
  }))
  const result = store.read(owner, cwd, job.id)
  assert.equal(cancelled, true)
  assert.equal(result.state, 'cancelled')
  assert.equal(result.result?.commits.length, 1)
  assert.equal(result.result?.commits[0].title, 'feat: first commit before cancel')

  // Stop before start resolves
  const second = await store.start(owner, cwd, crypto.randomUUID(), preset, ['new.txt'])
  const secondDir = store.directory(owner, cwd, second.id)
  let ran = false
  await runAutomaticCommit(secondDir, async () => {
    store.stop(owner, cwd, second.id)
    await new Promise(resolve => setTimeout(resolve, 260))
    return {
      attach: () => () => {},
      setModel: async () => {},
      answerPermission: () => {},
      cancel: () => {},
      disposeAndWait: async () => {},
      runOnce: async () => { ran = true; return 'end_turn' },
    }
  })
  assert.equal(ran, false)
  assert.equal(store.read(owner, cwd, second.id).state, 'cancelled')
})

test('disconnect before execution and model errors fail cleanly with phase context', async () => {
  const { cwd, git, store } = await fixture()
  const head = await git.revparse('HEAD')
  const job = await store.start(owner, cwd, crypto.randomUUID(), preset, ['file.txt'])
  gitConnections.remove(owner)
  await runAutomaticCommit(store.directory(owner, cwd, job.id), async () => {
    throw new Error('should not start')
  })
  const disconnected = store.read(owner, cwd, job.id)
  assert.equal(disconnected.state, 'failed')
  assert.match(disconnected.error!, /Git 계정/)
  assert.equal(await git.revparse('HEAD'), head)

  const second = await fixture()
  const job2 = await second.store.start(owner, second.cwd, crypto.randomUUID(), preset, ['file.txt'])
  await runAutomaticCommit(second.store.directory(owner, second.cwd, job2.id), async () => ({
    attach: () => () => {},
    setModel: async () => { throw { message: 'unknown model', code: -32602 } },
    answerPermission: () => {},
    cancel: () => {},
    disposeAndWait: async () => {},
    runOnce: async () => 'end_turn',
  }))
  const failed = second.store.read(owner, second.cwd, job2.id)
  assert.equal(failed.state, 'failed')
  assert.match(failed.error!, /모델 설정/)
  assert.match(failed.error!, /unknown model/)
})

test('idempotency, lost tmux recovery, approve rejection, and HTTP permissions', async () => {
  const { cwd, store, manager, launches } = await fixture()
  const id = crypto.randomUUID()
  const first = await store.start(owner, cwd, id, preset, ['file.txt'])
  const replay = await store.start(owner, cwd, id, preset, ['file.txt'])
  assert.equal(replay.id, first.id)
  assert.equal(launches(), 1)
  const directory = store.directory(owner, cwd, id)
  fs.writeFileSync(path.join(directory, 'state.json'), JSON.stringify({ ...first, startedAt: Date.now() - 20_000 }))
  const recovered = await store.latest(owner, cwd)
  assert.equal(recovered?.state, 'failed')
  assert.equal(fs.existsSync(path.join(directory, 'input.json')), false)

  await assert.rejects(store.approve(owner, cwd, id, [0]), /검토 단계 없이/)

  const app = express()
  app.use(express.json())
  let role: 'owner' | 'guest' = 'owner'
  app.use((req, _res, next) => {
    req.auth = {
      email: role === 'owner' ? owner : 'guest@example.test',
      role,
      mustChangePassword: false,
    }
    next()
  })
  app.use('/api/git/ai-commit', createGitAiCommitRouter(store))
  const server = app.listen(0)
  await once(server, 'listening')
  try {
    const port = (server.address() as { port: number }).port
    const base = `http://127.0.0.1:${port}/api/git/ai-commit?project=${encodeURIComponent(path.basename(cwd))}&workspace=${encodeURIComponent(temp)}`
    const missingFiles = await fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: crypto.randomUUID(), choice: preset, files: [] }) })
    assert.equal(missingFiles.status, 400)
    const wrongWs = await fetch(`http://127.0.0.1:${port}/api/git/ai-commit?project=${encodeURIComponent(path.basename(cwd))}&workspace=/nope`)
    assert.equal(wrongWs.status, 400)
    setFeature('guest@example.test', 'git', false)
    role = 'guest'
    const forbidden = await fetch(base)
    assert.equal(forbidden.status, 403)
    setFeature('guest@example.test', 'git', null)

    role = 'owner'
    const baseTime = Date.now() + 10_000
    const firstId = crypto.randomUUID()
    const secondId = crypto.randomUUID()
    const first = await store.start(owner, cwd, firstId, preset, ['file.txt'])
    fs.writeFileSync(path.join(store.directory(owner, cwd, firstId), 'state.json'), JSON.stringify({ ...first, state: 'completed', startedAt: baseTime, finishedAt: baseTime + 1000 }))
    const second = await store.start(owner, cwd, secondId, preset, ['new.txt'])
    fs.writeFileSync(path.join(store.directory(owner, cwd, secondId), 'state.json'), JSON.stringify({ ...second, state: 'completed', startedAt: baseTime + 2000, finishedAt: baseTime + 3000 }))
    const listed = await fetch(base).then(res => res.json() as Promise<{ job: GitAiCommitJob | null; history: GitAiCommitJob[] }>)
    assert.equal(listed.job?.id, secondId)
    assert.deepEqual(listed.history.slice(0, 2).map(item => item.id), [secondId, firstId])
  } finally {
    server.close()
  }
  void manager
})

let tmux: string | undefined
try { tmux = execFileSync('which', ['tmux'], { encoding: 'utf8' }).trim() } catch { /* optional */ }
test('real isolated tmux runs a separate ACP session that executes /commit and records created commits', { skip: !tmux, timeout: 30_000 }, async () => {
  const { cwd } = await fixture()
  const socket = `mew-git-ai-test-${crypto.randomBytes(6).toString('hex')}`
  const bin = path.join(temp, 'bin')
  fs.mkdirSync(bin, { recursive: true })
  fs.writeFileSync(path.join(bin, 'tmux'), `#!/bin/sh\nexec '${tmux}' -L '${socket}' "$@"\n`, { mode: 0o700 })
  const adapter = path.join(temp, 'fake-acp.mjs')
  fs.writeFileSync(adapter, `
import { AgentSideConnection, ndJsonStream, PROTOCOL_VERSION } from ${JSON.stringify(import.meta.resolve('@agentclientprotocol/sdk'))};
import { Readable, Writable } from 'node:stream';
import { execFileSync } from 'node:child_process';
let model = '';
new AgentSideConnection(conn => ({
  initialize: async () => ({ protocolVersion: PROTOCOL_VERSION, agentCapabilities: {} }),
  newSession: async () => ({ sessionId: 'commit-only', models: { currentModelId: 'default[medium]', availableModels: [{ modelId: 'selected-model[medium]', name: 'Selected' }] } }),
  unstable_setSessionModel: async p => { model = p.modelId; return {} },
  prompt: async ({ sessionId, prompt }) => {
    if (model !== 'selected-model[medium]') throw Error('legacy preset model not resolved');
    if (!prompt.some(p => p.text?.includes('/commit'))) throw Error('missing /commit instruction');
    await conn.sessionUpdate({ sessionId, update: { sessionUpdate: 'tool_call', toolCallId: 'c1', title: 'git commit', status: 'in_progress', kind: 'execute' } });
    execFileSync('git', ['add', '--', 'file.txt', 'new.txt']);
    execFileSync('git', ['commit', '-m', 'feat: isolated commit']);
    await conn.sessionUpdate({ sessionId, update: { sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'completed' } });
    await conn.sessionUpdate({ sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Created feat: isolated commit.' } } });
    return { stopReason: 'end_turn' };
  },
  cancel: async () => {}
}), ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));
`)
  const saved = { PATH: process.env.PATH, MEW_AGENT_CODEX_CMD: process.env.MEW_AGENT_CODEX_CMD, MEW_AGENT_CODEX_ARGS: process.env.MEW_AGENT_CODEX_ARGS, MEW_AGENT_MEMORY_SCOPE: process.env.MEW_AGENT_MEMORY_SCOPE }
  Object.assign(process.env, { PATH: `${bin}:${saved.PATH}`, MEW_AGENT_CODEX_CMD: process.execPath, MEW_AGENT_CODEX_ARGS: adapter, MEW_AGENT_MEMORY_SCOPE: 'off' })
  try {
    const manager = createTmuxManager({ cwd })
    const store = new GitAiCommitStore(manager, path.join(temp, 'real-jobs'))
    const job = await store.start(owner, cwd, crypto.randomUUID(), preset, ['file.txt', 'new.txt'])
    const deadline = Date.now() + 20_000
    let result = job
    while (result.state === 'starting' || result.state === 'running' || result.state === 'committing') {
      assert.ok(Date.now() < deadline, `job timeout: ${result.output}`)
      await new Promise(resolve => setTimeout(resolve, 100))
      result = store.read(owner, cwd, job.id)
    }
    assert.equal(result.state, 'completed', result.error)
    assert.equal(result.result?.commits[0]?.title, 'feat: isolated commit')
    assert.deepEqual(result.result?.commits[0]?.files, ['file.txt', 'new.txt'])
    assert.equal((result.events ?? []).some(e => e.type === 'update' && e.update.sessionUpdate === 'tool_call'), true)
    assert.equal((await new GitAiCommitStore(manager, store.root).latest(owner, cwd))?.id, job.id)
  } finally {
    for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value }
    try { execFileSync(tmux!, ['-L', socket, 'kill-server']) } catch { /* exited */ }
  }
})
