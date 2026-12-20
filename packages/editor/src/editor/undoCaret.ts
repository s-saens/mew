// 되돌리기 전후 문서를 비교해 실제로 바뀐 곳으로 커서와 스크롤을 옮긴다.
import type { Node as PMNode } from '@tiptap/pm/model'

/** 바뀐 구간의 끝 위치(입력을 이어가던 느낌의 자리). 문서가 안 바뀌었으면 null */
export function changedCaretPos(before: PMNode, after: PMNode): number | null {
  const start = before.content.findDiffStart(after.content)
  if (start === null) return null
  const end = after.content.findDiffEnd(before.content)
  // 반복 문자처럼 삽입·삭제 구간이 겹치면 diffEnd가 diffStart보다 앞설 수 있어 diffStart로 받친다
  return Math.min(end ? Math.max(end.a, start) : start, after.content.size)
}
