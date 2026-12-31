import { randomUUID } from 'node:crypto'
import { acquireWorktreeSlot, resolvePrimaryCheckout } from './git-worktree-pool.ts'
import { landingPolicy } from './worktree-landing-store.ts'
import { SlotWriter } from './worktree-writer.ts'
import { emitNotificationIpc } from './notification-ipc.ts'
import { getUser } from './auth.ts'
import { runWithAgentAccount } from './agent-account-settings.ts'
// 예약 작업용 일회성 ACP runner. crontab/tmux는 이 파일만 실행하고, 실제 런타임 선택은 agentRuntimes.ts가 한다.
import fs from 'node:fs'
import { parseAgentContext } from './agent-context.ts'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { AgentSession, type AgentEvent, isAcpRuntime } from './agentAcp.ts'
import { normalizeChoice } from './agentChoice.ts'
import type { AgentChoice } from '../shared/agent-choice.ts'

export async function runScheduledPrompt(session: Pick<AgentSession, 'setModel' | 'runOnce'> & Partial<Pick<AgentSession, 'setThinking' | 'useFullAccess'>>, prompt: string, choice?: AgentChoice) {
  await session.useFullAccess?.()
  if (choice?.modelId) await session.setModel(choice.modelId)
  if (choice?.thinkingId && choice.thinkingConfigId) await session.setThinking?.(choice.thinkingConfigId, choice.thinkingId)
  return session.runOnce(prompt)
}

function arg(name: string): string {
  const flag = `--${name}`
  const i = process.argv.indexOf(flag)
  const value = i >= 0 ? process.argv[i + 1] : ''
  if (!value) throw new Error(`${flag} 값이 필요합니다`)
  return value
}

function lineFromEvent(event: AgentEvent): string | null {
  if (event.type === 'update') {
    const update = event.update
    if (update.sessionUpdate === 'agent_message_chunk' || update.sessionUpdate === 'user_message_chunk') {
      const content = update.content
      if (!Array.isArray(content) && content?.type === 'text') return content.text
    }
    if (update.sessionUpdate === 'tool_call') return `\n[tool] ${update.toolCallId}\n`
    if (update.sessionUpdate === 'tool_call_update') return `\n[tool:update] ${update.toolCallId}\n`
    return null
  }
  if (event.type === 'turn_start') return '\n[mew] turn started\n'
  if (event.type === 'turn_end') return `\n[mew] turn ended: ${event.stopReason}\n`
  if (event.type === 'error') return `\n[mew:error] ${event.message}\n`
  if (event.type === 'permission') return `\n[mew:permission] ${event.toolCall.title ?? event.toolCall.kind}\n`
  return null
}

async function main() {
  const account = process.argv.includes('--account') ? arg('account') : null
  if (account) {
    const user = getUser(account)
    if (user?.role !== 'owner' || user.mustChangePassword) throw new Error('예약 작업 소유자 로그인이 필요합니다')
  }
  return runWithAgentAccount(account, () => mainForAccount(account))
}

async function mainForAccount(account: string | null) {
  const runtime = arg('runtime')
  if (!isAcpRuntime(runtime)) throw new Error(`예약 실행을 지원하지 않는 에이전트 런타임입니다: ${runtime}`)
  const promptFile = arg('prompt-file')
  const logFile = arg('log-file')
  let cwd = arg('cwd')
  const prompt = fs.readFileSync(promptFile, 'utf8')
  // 아직 다시 저장되지 않은 크론 줄은 --agent-set-file로 같은 모양의 JSON을 넘긴다.
  const choiceFlag = ['choice-file', 'agent-set-file'].find(name => process.argv.includes(`--${name}`))
  const choice = choiceFlag ? normalizeChoice(JSON.parse(fs.readFileSync(arg(choiceFlag), 'utf8'))) : undefined
  if (choice && choice.runtime !== runtime) throw new Error('예약 작업의 에이전트 설정과 런타임이 일치하지 않습니다')
  const primary = await resolvePrimaryCheckout(cwd)
  let writer: SlotWriter | undefined
  if (landingPolicy(primary?.primaryRoot ?? cwd)) {
    if (!account || primary?.primaryRoot !== cwd) throw new Error('Scheduled work requires the enrolled project owner and root')
    const tabId = 'schedule-' + randomUUID()
    const checkout = await acquireWorktreeSlot(cwd, { mode: 'isolated', tabId }, { account, ownerKind: 'schedule' })
    cwd = checkout.cwd
    writer = new SlotWriter(cwd, account, tabId, runtime)
    if (!writer.validate()) throw new Error('Reservation unavailable')
  }
  fs.mkdirSync(path.dirname(logFile), { recursive: true })
  const log = fs.createWriteStream(logFile, { flags: 'a' })
  const write = (text: string) => {
    process.stdout.write(text)
    log.write(text)
  }

  write(`\n[mew] ${new Date().toISOString()} runtime=${runtime} cwd=${cwd}\n`)
  const context = process.argv.includes('--context') ? parseAgentContext(JSON.parse(arg('context'))) : undefined
  if (context === null) throw new Error('예약 작업의 문서 연결이 올바르지 않습니다')
  const session = await AgentSession.start(runtime, undefined, cwd, undefined, context)
  const detach = session.attach((event) => {
    const line = lineFromEvent(event)
    if (line) write(line)
  })
  try {
    if (writer && !writer.start()) throw new Error('Slot in use')
    const stop = await runScheduledPrompt(session, prompt, choice)
    if (writer && (stop !== 'end_turn' || !session.canSubmitWork)) throw new Error('Incomplete scheduled work')
    if (writer && account) {
      await writer.finish(true)
      await emitNotificationIpc({ type: 'landing_ready', account, cwd })
    }
  } finally {
    detach()
    await session.disposeAndWait()
    if (writer?.writing) await writer.finish(false)
    await new Promise<void>((resolve) => log.end(resolve))
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((err: unknown) => {
  const message = err instanceof Error ? err.stack || err.message : String(err)
  console.error(message)
  process.exitCode = 1
})
