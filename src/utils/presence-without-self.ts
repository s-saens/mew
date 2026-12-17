// 내가 포커스한 문서의 presence 목록에는 내 연결 색도 들어 있다 — 탭 점은 "다른 사람"만 보여 주도록
// 그 문서에서 내 색 하나만 뺀다. 같은 계정의 다른 기기·탭은 별도 연결이라 그대로 남는다.
export function presenceWithoutSelf(presence: Record<string, string[]>, focusedPath: string | null, selfColor: string): Record<string, string[]> {
  const colors = focusedPath ? presence[focusedPath] : undefined
  const index = colors?.indexOf(selfColor) ?? -1
  if (!colors || index < 0) return presence
  return { ...presence, [focusedPath!]: colors.filter((_, i) => i !== index) }
}
