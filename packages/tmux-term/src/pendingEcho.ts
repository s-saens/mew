import type { Terminal } from '@xterm/xterm'

// 응답이 이보다 늦으면 표시를 거둔다 — 비밀번호 입력처럼 되돌아오지 않는 글자가 화면에 남지 않게.
const PENDING_ECHO_TIMEOUT_MS = 1000
const MAX_PENDING_CHARS = 32
const WIDE = /[\u1100-\u115f\u2e80-\u303e\u3041-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/

export function cellWidth(char: string): number {
  return WIDE.test(char) ? 2 : 1
}

/** 커서가 advanced칸 나아갔을 때 아직 화면에 돌아오지 않은 글자. 예상과 다르게 움직였으면 전부 버린다. */
export function remainingEcho(pending: string, advanced: number): string {
  if (advanced === 0) return pending
  const chars = [...pending]
  let count = 0
  let cells = 0
  while (count < chars.length && cells + cellWidth(chars[count]) <= advanced) cells += cellWidth(chars[count++])
  return count === 0 ? '' : chars.slice(count).join('')
}

/**
 * xterm은 조합이 끝난 글자를 곧바로 숨기고 서버가 되돌려줄 때 비로소 그린다. 한글은 글자마다 조합이 끝나므로
 * 그 왕복 시간 동안 방금 친 글자가 사라지고 다음 글자가 그 자리에 겹쳤다가 옆으로 튄다.
 * 되돌아올 때까지 확정한 글자를 커서 자리에 대신 그리고, 조합 중인 글자는 그 뒤로 민다.
 */
export function attachPendingEcho(term: Terminal): () => void {
  const screen = term.element?.querySelector<HTMLElement>('.xterm-screen')
  const composition = term.element?.querySelector<HTMLElement>('.composition-view')
  if (!screen || !composition?.parentElement) return () => {}
  const view = document.createElement('div')
  view.className = 'mew-pending-echo'
  view.setAttribute('aria-hidden', 'true')
  view.hidden = true
  composition.parentElement.append(view)

  let pending = ''
  let anchor = 0
  let timer: number | null = null
  const cursorCell = () => {
    const buffer = term.buffer.active
    return (buffer.baseY + buffer.cursorY) * term.cols + buffer.cursorX
  }

  function draw() {
    const buffer = term.buffer.active
    const visible = pending !== '' && buffer.viewportY === buffer.baseY
    const width = screen!.offsetWidth / term.cols
    const height = screen!.offsetHeight / term.rows
    view.hidden = !visible
    let cells = 0
    view.replaceChildren(...(visible ? [...pending] : []).map(char => {
      const cell = document.createElement('span')
      cell.textContent = char
      cell.style.width = `${cellWidth(char) * width}px`
      cells += cellWidth(char)
      return cell
    }))
    composition!.style.marginLeft = cells ? `${cells * width}px` : ''
    if (!visible) return
    Object.assign(view.style, {
      left: `${Math.min(buffer.cursorX, term.cols - 1) * width}px`,
      top: `${buffer.cursorY * height}px`,
      height: `${height}px`,
      lineHeight: `${height}px`,
      fontFamily: term.options.fontFamily,
      fontSize: `${term.options.fontSize}px`,
    })
  }

  function set(next: string) {
    if (timer !== null) window.clearTimeout(timer)
    timer = next ? window.setTimeout(() => set(''), PENDING_ECHO_TIMEOUT_MS) : null
    pending = next
    draw()
  }

  const data = term.onData(input => {
    const printable = [...input].every(char => char >= ' ' && char !== '\x7f')
    // 영문은 조합이 없어 원래 깜빡이지 않는다. 확정한 한글 뒤에 이어진 글자(공백 등)만 함께 잇는다.
    const starts = [...input].some(char => cellWidth(char) === 2)
    if (!printable || pending.length + input.length > MAX_PENDING_CHARS) { if (pending) set(''); return }
    if (!pending && !starts) return
    if (!pending) anchor = cursorCell()
    set(pending + input)
  })
  const render = term.onRender(() => {
    if (!pending) return
    const cell = cursorCell()
    const next = remainingEcho(pending, cell - anchor)
    anchor = cell
    if (next !== pending) set(next)
    else draw()
  })
  const buffers = term.buffer.onBufferChange(() => { if (pending) set('') })

  return () => {
    if (timer !== null) window.clearTimeout(timer)
    data.dispose()
    render.dispose()
    buffers.dispose()
    view.remove()
  }
}
