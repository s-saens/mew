import type { SessionMeta } from './agentAcp.ts'
import { connectExistingAgentHost, type AgentHostClient } from './agentHost.ts'
import { AgentTabPreviewError, savedAgentTab } from './agent-tab-preview.ts'
import type { RequestAuth } from './reqAuth.ts'

export type AgentTabQueue = Pick<SessionMeta, 'queued' | 'queuedKinds' | 'queuedScheduled'>
const TIMEOUT_MS = 5_000

/**
 * Pending work of an account-owned tab that the caller has not opened. It reads a running supervisor and never
 * starts one: the queue lives only in that process, so null means nothing is waiting.
 */
export async function readAgentTabQueue(
  currentAuth: () => RequestAuth,
  workspace: unknown,
  tab: unknown,
  connect: typeof connectExistingAgentHost = connectExistingAgentHost,
): Promise<AgentTabQueue | null> {
  const { email, target } = savedAgentTab(currentAuth(), workspace, tab)
  if (!target) return null
  let client: AgentHostClient | undefined
  let timer: NodeJS.Timeout | undefined
  let done = false
  try {
    const meta = await new Promise<SessionMeta>((resolve, reject) => {
      const fail = (message: string) => reject(new AgentTabPreviewError(503, message))
      timer = setTimeout(() => fail('The agent did not report its queue in time'), TIMEOUT_MS)
      connect(target.runtime, tab as string, target.cwd, {
        history: { turns: 1, deferWork: true },
        onEvent: event => { if (event.type === 'meta') resolve(event.meta) },
        onFatal: fail,
        onClose: () => fail('The agent connection closed'),
      }).then(value => { if (done) value.close(); else client = value }, reject)
    })
    if (savedAgentTab(currentAuth(), workspace, tab).email !== email) throw new AgentTabPreviewError(403, 'Agent account changed')
    return { queued: meta.queued, queuedKinds: meta.queuedKinds, queuedScheduled: meta.queuedScheduled }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ECONNREFUSED') return null
    throw err
  } finally {
    done = true
    clearTimeout(timer)
    client?.close()
  }
}
