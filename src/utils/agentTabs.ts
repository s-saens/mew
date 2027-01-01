/**
 * 세션 이름 규칙 — 이름이 붙는 길이 셋이라 여기 모아 둔다: 사람이 직접 붙인 이름(`renamed`),
 * 에이전트가 답변마다 정하는 제목(`title`), 대화에서 뽑은 이름(첫 질문·불러온 세션 제목).
 * 앞에 적은 쪽이 이긴다 — 안 그러면 사람이 붙인 이름을 다음 턴이 도로 덮는다.
 */
/** runtime 없음(undefined)=ADR 0062 이전 저장값, null=새 탭의 명시적 미선택 */
export type AgentTab = {
  id: string
  label: string
  runtime?: string | null
  cwd?: string | null
  /** 격리 워밍 워크트리 슬롯 ID (예: `slot-1`). */
  worktreeSlot?: string
  renamed?: boolean
  /** 에이전트가 정한 제목. 서버의 `set_session_title` 도구가 적는다. */
  title?: string
  /** 같은 탭이 런타임·cwd를 갈아타도 각 대화로 돌아가기 위한 ACP 세션 포인터 */
  sessionIds?: Record<string, string>
  /** 런타임을 바꾼 직후, 새 세션이 이어받을 이전 대화 `<runtime>:<sessionId>` */
  continueFrom?: string
  /** 탭의 시작 모델·노력도. 런타임을 다시 고르면 사라진다. */
  preset?: { modelId: string; thinkingId?: string; thinkingConfigId?: string }
  /** 설정되면 단일 ACP 런타임 대신 저장된 에이전트 팀으로 동작하는 세션이다. */
  teamId?: string
  /** 팀 목록 로드 전에도 카드·탭 아이콘을 즉시 그리기 위한 아이콘 스냅샷 */
  teamIcon?: string
}

export function isTeamTab(tab: Pick<AgentTab, 'teamId'> | null | undefined): tab is AgentTab & { teamId: string } {
  return typeof tab?.teamId === 'string' && tab.teamId.length > 0
}

/** One-shot input for opening a conversation; never part of persisted tab state. */
export type RequestedAgentTab = AgentTab & { initialDraft?: string; inlinePrompt?: string }

function sessionSlot(runtime: string, cwd: string): string {
  return JSON.stringify([runtime, cwd])
}

export function sessionIdOf(tab: AgentTab, runtime: string, cwd: string): string | null {
  return tab.sessionIds?.[sessionSlot(runtime, cwd)] ?? null
}

/** 화면에 아직 mount되지 않은 탭까지 포함해, 다른 탭이 기억하는 모든 세션을 점유로 본다. */
export function sessionIdsExcept(tabs: AgentTab[], tabId: string): string[] {
  const ids = new Set<string>()
  for (const tab of tabs) {
    if (tab.id === tabId) continue
    for (const sessionId of Object.values(tab.sessionIds ?? {})) ids.add(sessionId)
  }
  return [...ids]
}

/**
 * 탭을 닫지 않은 채 감독이 유휴 종료된 뒤에도 같은 ACP 세션을 resume한다.
 * 이미 있던 세션이 다른 세션으로 바뀌면 옛 대화의 제목은 버리고 `fallback` 이름으로 돌아간다.
 */
export function withSessionId(
  tabs: AgentTab[],
  id: string,
  runtime: string,
  cwd: string,
  sessionId: string | null,
  fallback?: string,
): AgentTab[] {
  const tab = tabs.find((item) => item.id === id)
  if (!tab) return tabs
  const slot = sessionSlot(runtime, cwd)
  const current = tab.sessionIds?.[slot] ?? null
  if (current === sessionId) return tabs
  return tabs.map((item) => {
    if (item.id !== id) return item
    const sessionIds = { ...item.sessionIds }
    if (sessionId) sessionIds[slot] = sessionId
    else delete sessionIds[slot]
    return {
      ...item,
      ...(Object.keys(sessionIds).length > 0 ? { sessionIds } : { sessionIds: undefined }),
      ...(current && fallback ? { title: undefined, ...(item.renamed ? {} : { label: fallback }) } : {}),
    }
  })
}

/**
 * 대화에서 뽑은 이름을 얹는다 — 사람이 직접 붙인 탭은 그대로 둔다.
 * 대화를 끝쪽만 불러온 창은 진짜 첫 질문을 모르므로 `unnamed`(런타임 이름)를 넘겨 아직 이름 없는 탭에만 붙인다.
 * 안 그러면 불러온 범위가 다른 두 창이 계정 장부의 이름을 끝없이 서로 덮어쓴다.
 */
export function withAutoLabel(tabs: AgentTab[], id: string, label: string, unnamed?: string): AgentTab[] {
  const tab = tabs.find((t) => t.id === id)
  if (!tab || !label || tab.renamed || tab.label === label) return tabs
  if (unnamed !== undefined && tab.label !== unnamed) return tabs
  return tabs.map((t) => (t.id === id ? { ...t, label } : t))
}

/** 사람이 붙인 이름. 빈 이름은 `fallback`이 있으면 자동 이름으로 되돌리고, 없으면 취소다. */
export function withRename(tabs: AgentTab[], id: string, label: string, fallback?: string): AgentTab[] {
  const next = label.trim()
  if (!next) return fallback ? tabs.map((t) => (t.id === id ? { ...t, label: fallback, renamed: undefined } : t)) : tabs
  return tabs.map((t) => (t.id === id ? { ...t, label: next, renamed: true } : t))
}
