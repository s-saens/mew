/** 예약 작업·AI 커밋·도우미처럼 창 밖에서 에이전트를 띄울 때 고르는 조합. 권한은 늘 전체 허용이다. */
export interface AgentChoice {
  runtime: string
  /** 빈 문자열이면 런타임 기본 모델 */
  modelId: string
  thinkingId?: string
  thinkingConfigId?: string
}
