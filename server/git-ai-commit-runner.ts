import { runWithAgentAccount } from './agent-account-settings.ts'
import { gitConnections } from './git-connections.ts'
import { pathsForWorkspace, workspaceContext } from './paths.ts'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { execFile } from 'node:child_process'
import { terminalBackend } from '../packages/tmux-term/src/server/backends/index.ts'
import { AgentSession, describeError, type AgentEvent } from './agentAcp.ts'
import { writeFileAtomic } from './dataDir.ts'
import type { GitAiCommitInput } from './git-ai-commit.ts'
import { simpleGit } from 'simple-git'
import type { GitAiCommitEvent, GitAiCommitJob, GitCommitResult } from '../shared/git-ai-commit.ts'
import { agentDisplayEvent, isMcpStartupEvent } from '../shared/agent-display.ts'
import { runWithCommitLanguageSnapshot } from './agent-guidance.ts'

type CommitSession = Pick<AgentSession, 'attach' | 'setModel' | 'runOnce' | 'answerPermission' | 'cancel' | 'disposeAndWait'> & Partial<Pick<AgentSession, 'setThinking' | 'useFullAccess'>>
type StartSession = (runtime: string, cwd: string) => Promise<CommitSession>

const MAX_EVENTS = 250
const MAX_EVENT_TEXT = 64_000
const MAX_OUTPUT = 12_000

async function readCreatedCommits(cwd: string, baseHead: string): Promise<GitCommitResult[]> {
  const git = simpleGit(cwd)
  const currentHead = await git.raw(['rev-parse', '--verify', 'HEAD']).then(value => value.trim(), () => '')
  if (!currentHead || currentHead === baseHead) return []
  const range = baseHead ? `${baseHead}..HEAD` : 'HEAD'
  const raw = await git.raw(['log', '--reverse', '--format=%H%x1f%s%x1f%b%x1e', range]).catch(() => '')
  const commits: GitCommitResult[] = []
  for (const record of raw.split('\x1e')) {
    const trimmed = record.replace(/^\r?\n/, '')
    if (!trimmed) continue
    const [hash = '', title = '', description = ''] = trimmed.split('\x1f')
    if (!hash) continue
    const filesRaw = await git.raw(['diff-tree', '--no-commit-id', '--name-only', '-r', '--root', '-z', hash]).catch(() => '')
    commits.push({ hash, title: title.trim(), description: description.trim(), files: filesRaw.split('\0').filter(Boolean) })
  }
  return commits
}

/** A separate terminal process owns the ACP lifetime and durable result. */
export async function runAutomaticCommit(directory: string, start: StartSession = (runtime, cwd) => AgentSession.start(runtime, undefined, cwd), timeoutMs = 10 * 60_000): Promise<void> {
  const input = JSON.parse(fs.readFileSync(path.join(directory, 'input.json'), 'utf8')) as GitAiCommitInput
  let job = JSON.parse(fs.readFileSync(path.join(directory, 'state.json'), 'utf8')) as GitAiCommitJob
  if (job.mode !== 'commit') throw new Error('이전 버전의 초안 작업은 자동 실행할 수 없습니다')
  job.events ??= []

  let lock: string | undefined
  let session: CommitSession | undefined
  let starting: Promise<CommitSession> | undefined
  let detach: (() => void) | undefined
  let cancelled = false
  let halted = false
  let ended = false
  let phase = '에이전트 준비'
  let eventTextLength = 0
  let flush: NodeJS.Timeout | undefined

  const save = () => {
    if (flush) { clearTimeout(flush); flush = undefined }
    writeFileAtomic(path.join(directory, 'state.json'), JSON.stringify(job))
  }
  const scheduleSave = () => {
    if (!flush) flush = setTimeout(() => { flush = undefined; save() }, 150)
  }
  const log = (text: string) => {
    process.stdout.write(text)
    job.output = (job.output + text).slice(-MAX_OUTPUT)
    scheduleSave()
  }
  const setPhase = (next: string) => {
    phase = next
    job.phase = next
    save()
  }

  const recordTextChunk = (sessionUpdate: 'agent_message_chunk' | 'agent_thought_chunk', text: string, messageId?: string) => {
    if (!text) return
    const events = job.events!
    if (eventTextLength >= MAX_EVENT_TEXT) { job.truncated = true; return }
    const remaining = MAX_EVENT_TEXT - eventTextLength
    const slice = text.length > remaining ? text.slice(0, remaining) : text
    if (slice.length < text.length) job.truncated = true
    eventTextLength += slice.length
    const last = events.at(-1)
    if (last?.type === 'update' && last.update.sessionUpdate === sessionUpdate && (!messageId || !last.update.messageId || last.update.messageId === messageId)) {
      last.update.content.text += slice
      if (messageId && !last.update.messageId) last.update.messageId = messageId
    } else {
      if (events.length >= MAX_EVENTS) { events.shift(); job.truncated = true }
      events.push({ type: 'update', update: { sessionUpdate, ...(messageId ? { messageId } : {}), content: { type: 'text', text: slice } } })
    }
    scheduleSave()
  }

  const recordEvent = (event: AgentEvent) => {
    if (event.type !== 'update' || isMcpStartupEvent(event)) return
    const displayEvent = agentDisplayEvent(event)
    const update = displayEvent.update as Record<string, unknown>
    const kind = update.sessionUpdate
    if (kind === 'agent_message_chunk' || kind === 'agent_thought_chunk') {
      const content = update.content as { type?: string; text?: string } | undefined
      if (content && !Array.isArray(content) && content.type === 'text' && typeof content.text === 'string') {
        const messageId = typeof update.messageId === 'string' ? update.messageId : undefined
        recordTextChunk(kind, content.text, messageId)
        if (kind === 'agent_message_chunk') log(content.text)
      }
      return
    }
    const events = job.events!
    if (kind === 'tool_call') {
      const toolCallId = typeof update.toolCallId === 'string' ? update.toolCallId : ''
      if (!toolCallId) return
      const entry: GitAiCommitEvent = {
        type: 'update',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId,
          title: typeof update.title === 'string' ? update.title : '',
          ...(typeof update.status === 'string' ? { status: update.status } : {}),
          ...(typeof update.kind === 'string' ? { kind: update.kind } : {}),
          ...(update.display && typeof update.display === 'object' ? { display: update.display as Record<string, unknown> } : {}),
        },
      }
      if (events.length >= MAX_EVENTS) { events.shift(); job.truncated = true }
      events.push(entry)
      save()
      return
    }
    if (kind === 'tool_call_update') {
      const toolCallId = typeof update.toolCallId === 'string' ? update.toolCallId : ''
      if (!toolCallId) return
      const existing = events.findLast(item => item.type === 'update' && item.update.sessionUpdate === 'tool_call' && item.update.toolCallId === toolCallId)
      if (existing && existing.type === 'update' && existing.update.sessionUpdate === 'tool_call') {
        if (typeof update.title === 'string' && update.title) existing.update.title = update.title
        if (typeof update.status === 'string' && update.status) existing.update.status = update.status
        if (typeof update.kind === 'string' && update.kind) existing.update.kind = update.kind
        if (update.display && typeof update.display === 'object') {
          existing.update.display = { ...(existing.update.display ?? {}), ...(update.display as Record<string, unknown>) }
        }
      }
      if (update.status === 'completed' || update.status === 'failed') save()
      else scheduleSave()
      return
    }
    if (kind === 'plan' && Array.isArray(update.entries)) {
      const entries = (update.entries as { content?: unknown; status?: unknown; priority?: unknown }[]).flatMap(item => {
        if (!item || typeof item.content !== 'string') return []
        const status: 'pending' | 'in_progress' | 'completed' = item.status === 'completed' || item.status === 'in_progress' || item.status === 'pending' ? item.status : 'pending'
        return [{ content: item.content, status, ...(typeof item.priority === 'string' ? { priority: item.priority } : {}) }]
      })
      const existingIndex = events.findLastIndex(item => item.type === 'update' && item.update.sessionUpdate === 'plan')
      const entry: GitAiCommitEvent = { type: 'update', update: { sessionUpdate: 'plan', entries } }
      if (existingIndex >= 0) events[existingIndex] = entry
      else events.push(entry)
      save()
    }
  }

  let interrupt!: (error: Error) => void
  const interrupted = new Promise<never>((_resolve, reject) => { interrupt = reject })
  void interrupted.catch(() => {})
  const stop = (message: string) => {
    if (!ended) {
      halted = true
      session?.cancel()
      interrupt(new Error(message))
    }
  }
  const poll = setInterval(() => {
    if (fs.existsSync(path.join(directory, 'stop'))) {
      cancelled = true
      stop('커밋 작업을 취소했습니다. 이미 만든 커밋은 유지됩니다.')
    }
  }, 200)
  const timeout = setTimeout(() => stop('커밋 시간이 10분을 초과했습니다. 다시 시도해 주세요.'), timeoutMs)

  try {
    if (fs.existsSync(path.join(directory, 'stop'))) {
      cancelled = true
      throw new Error('커밋 작업을 취소했습니다. 이미 만든 커밋은 유지됩니다.')
    }
    if (!input.owner || !input.connection) throw new Error('Git 계정을 연결하고 자동 커밋을 새로 실행하세요.')
    gitConnections.require(input.owner, input.connection.provider, input.connection.host, input.connection.id)

    const git = simpleGit(input.cwd)
    const gitDir = (await git.raw(['rev-parse', '--absolute-git-dir'])).trim()
    const lockPath = path.join(gitDir, 'mew-ai-commit.lock')
    try { fs.writeFileSync(lockPath, JSON.stringify({ pid: process.pid, directory }), { flag: 'wx', mode: 0o600 }); lock = lockPath }
    catch { throw new Error('이 저장소의 다른 AI 커밋이 진행 중입니다. 남은 변경을 확인하고 다시 실행하세요.') }

    const baseHead = input.baseHead ?? input.snapshot?.head ?? ''
    job.state = 'running'
    job.runtime ??= input.choice.runtime
    setPhase('에이전트 준비')
    log('에이전트 준비 중…\n')

    const callStarted = Date.now()
    await Promise.race([interrupted, (async () => {
      if (halted) throw new Error('커밋 작업이 중단되었습니다')
      starting = workspaceContext.run(
        pathsForWorkspace(input.cwd, input.owner),
        () => runWithAgentAccount(input.owner, () => start(input.choice.runtime, input.cwd)),
      )
      session = await starting
      if (halted) throw new Error('커밋 작업이 중단되었습니다')

      detach = session.attach((event: AgentEvent) => {
        if (event.type === 'permission') {
          const allow = event.options.find(option => option.kind === 'allow_always')
            ?? event.options.find(option => option.kind === 'allow_once')
          session?.answerPermission(event.id, allow?.optionId ?? null)
          return
        }
        recordEvent(event)
      })

      await session.useFullAccess?.()
      if (input.choice.modelId) {
        setPhase('모델 설정')
        log(`모델 설정 중: ${input.choice.modelId}\n`)
        await session.setModel(input.choice.modelId)
      }
      if (halted) throw new Error('커밋 작업이 중단되었습니다')
      if (input.choice.thinkingId && input.choice.thinkingConfigId) {
        await session.setThinking?.(input.choice.thinkingConfigId, input.choice.thinkingId)
      }

      setPhase('커밋 실행')
      log('/commit 실행 중…\n')
      const reason = await runWithCommitLanguageSnapshot(input.languageSnapshot, () => session!.runOnce(input.prompt))
      if (halted) throw new Error('커밋 작업이 중단되었습니다')
      if (reason !== 'end_turn') throw new Error(`에이전트가 커밋을 완료하지 못했습니다: ${reason}`)
      job.events!.push({ type: 'turn_end', stopReason: reason, durationMs: Date.now() - callStarted, endedAt: Date.now() })
    })()])

    const commits = await readCreatedCommits(input.cwd, baseHead)
    job.result = { commits, skipped: [] }
    job.state = 'completed'
    delete job.phase
  } catch (error) {
    stop('커밋 작업이 중단되었습니다')
    const baseHead = input.baseHead ?? input.snapshot?.head ?? ''
    const commits = await readCreatedCommits(input.cwd, baseHead).catch(() => [])
    if (commits.length > 0) job.result = { commits, skipped: [] }
    const message = `${phase}: ${describeError(error)}`
    job = { ...job, state: cancelled ? 'cancelled' : 'failed', error: message }
    log(`\n${message}\n`)
  } finally {
    ended = true
    clearInterval(poll); clearTimeout(timeout)
    session?.cancel()
    const started = session ?? await starting?.catch(() => undefined)
    detach?.()
    await started?.disposeAndWait()
    if (flush) clearTimeout(flush)
    if (lock) fs.rmSync(lock, { force: true })
    job.finishedAt = Date.now()
    save()
    fs.rmSync(path.join(directory, 'input.json'), { force: true })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const directory = process.argv[2]
  let session: string | undefined
  try {
    session = (JSON.parse(fs.readFileSync(path.join(directory, 'input.json'), 'utf8')) as GitAiCommitInput).session
    await runAutomaticCommit(directory)
  } catch (error) { console.error(error); process.exitCode = 1 }
  finally {
    // Also clean up when the user's tmux config enables remain-on-exit.
    if (!process.env.HC_TERMINAL_ID && session && /^mewcmd-git-[a-f0-9-]{36}$/.test(session)) execFile(terminalBackend.binary, terminalBackend.controlArgs(['kill-session', '-t', session]), () => {})
  }
}
