import type { AgentChoice } from '../shared/agent-choice.ts'
import { RUNTIMES } from './agentRuntimes.ts'

export class AgentChoiceError extends Error {}

/** 클라이언트·저장 파일의 조합을 검증한다. 모르는 필드(옛 id·name·role)는 버린다. */
export function normalizeChoice(input: unknown): AgentChoice {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new AgentChoiceError('에이전트 설정 형식이 올바르지 않습니다')
  const rec = input as Record<string, unknown>

  const runtime = typeof rec.runtime === 'string' ? rec.runtime : ''
  if (RUNTIMES[runtime]?.surface !== 'acp') throw new AgentChoiceError('지원하는 에이전트를 고르세요')

  const modelId = typeof rec.modelId === 'string' ? rec.modelId.trim() : ''
  if (modelId.length > 120) throw new AgentChoiceError('모델 id가 너무 깁니다')

  const thinking = {} as Pick<AgentChoice, 'thinkingId' | 'thinkingConfigId'>
  // codex는 노력도가 모델 id에 들어 있다.
  if (runtime !== 'codex') {
    for (const key of ['thinkingId', 'thinkingConfigId'] as const) {
      const value = rec[key]
      if (value === undefined || value === '') continue
      if (typeof value !== 'string' || value.length > 120) throw new AgentChoiceError('노력도 설정이 올바르지 않습니다')
      thinking[key] = value.trim()
    }
    if (!!thinking.thinkingId !== !!thinking.thinkingConfigId) throw new AgentChoiceError('노력도 설정이 올바르지 않습니다')
  }
  return { runtime, modelId, ...thinking }
}
