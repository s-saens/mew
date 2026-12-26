import type { Attributes } from '@tiptap/core'
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table'
import { DOMSerializer, type Node as PMNode } from '@tiptap/pm/model'

// ── 표 마크다운 직렬화 (tiptap-markdown 기본을 세 가지만 고친 것) ──────────────
// 1) 셀 안 문단 여러 개는 <br>로 이어 파이프 표를 유지한다 — 기본 구현은 문단 2개만 돼도
//    표 전체를 HTML로 덤프해 md 파일이 더러워진다 (셀에서 Enter 한 번이면 재현).
// 2) 그래도 HTML로 갈 수밖에 없는 구조(병합 셀·헤더 없는 표)는 colwidth를 벗기고 낸다 —
//    열 너비는 .mew/table-layout.json이 담당하는 레이아웃이라 md에 남기지 않는다.
// 3) 셀 안의 `|`는 코드 안이라도 `\|`로 쓴다 — 기본 구현은 그대로 내보내서 다음에 열 때 셀이
//    거기서 잘리고 뒤가 사라진다. 셀은 블록 시작이 아니므로 `1. `·`- ` 이스케이프는 하지 않는다.
// 클라이언트(Editor.tsx)와 서버(serverExtensions.ts)가 반드시 같이 써야 협업 병합에서
// 문서가 재포맷되지 않는다.

// Markdown pipe tables have no colgroup. Avoid a selector query and a copy
// of row.children for every cell. Keep Tiptap's parser for HTML widths.
function markdownCell(cell: typeof TableCell) {
  return cell.extend({
    addStorage() {
      return {
        ...this.parent?.(),
        markdown: {
          serialize(state: SerializerState, node: PMNode) {
            node.forEach((paragraph, _offset, index) => {
              if (index) state.write('<br>')
              if (paragraph.textContent.trim()) state.renderInline(paragraph, false)
            })
          },
        },
      }
    },
    addAttributes() {
      const attributes: Attributes = this.parent?.() ?? {}
      const width = attributes.colwidth
      const result: Attributes = {
        ...attributes,
        colwidth: {
          ...width,
          parseHTML(element) {
            const table = element.closest('table')
            if (!element.hasAttribute('colwidth') && !table?.getElementsByTagName('colgroup').length) return null
            return width?.parseHTML?.(element) ?? null
          },
        },
      }
      return result
    },
  })
}

export const markdownTableParts = [markdownCell(TableCell), markdownCell(TableHeader), TableRow]

type SerializerState = {
  out: string
  write(text: string): void
  ensureNewLine(): void
  closeBlock(node: PMNode): void
  render(node: PMNode, parent: PMNode, index: number): void
  renderInline(node: PMNode, fromBlockStart?: boolean): void
  inTable: boolean
}

function hasSpan(cell: PMNode): boolean {
  return (cell.attrs.colspan ?? 1) > 1 || (cell.attrs.rowspan ?? 1) > 1
}

function cellIsInlineable(cell: PMNode): boolean {
  let ok = cell.childCount > 0
  cell.forEach((child) => {
    if (child.type.name !== 'paragraph') ok = false
  })
  return ok
}

// tiptap-markdown의 판정에서 "문단 여러 개" 금지만 "문단 아닌 블록 금지"로 완화한 것
function isPipeSerializable(table: PMNode): boolean {
  let ok = true
  table.forEach((row, _offset, i) => {
    row.forEach((cell) => {
      const wantHeader = i === 0
      if ((cell.type.name === 'tableHeader') !== wantHeader) ok = false
      if (hasSpan(cell) || !cellIsInlineable(cell)) ok = false
    })
  })
  return ok
}

function stripColwidth(table: PMNode): PMNode {
  const json = table.toJSON() as { content?: Array<{ content?: Array<{ attrs?: Record<string, unknown> }> }> }
  for (const row of json.content ?? []) {
    for (const cell of row.content ?? []) {
      if (cell.attrs) cell.attrs = { ...cell.attrs, colwidth: null }
    }
  }
  return table.type.schema.nodeFromJSON(json)
}

export const MarkdownTable = Table.extend({
  addStorage() {
    return {
      ...this.parent?.(),
      markdown: {
        serialize(state: SerializerState, node: PMNode) {
          if (!isPipeSerializable(node)) {
            const dom = DOMSerializer.fromSchema(node.type.schema).serializeNode(stripColwidth(node)) as unknown as {
              outerHTML: string
            }
            state.write(dom.outerHTML)
            state.closeBlock(node)
            return
          }
          state.inTable = true
          node.forEach((row, _offset, i) => {
            state.write('| ')
            row.forEach((cell, _cellOffset, j) => {
              if (j) state.write(' | ')
              // render() settles tiptap-markdown's pending mark delimiters, which hold offsets into
              // state.out. Rendering the cell alone keeps them valid when the pipes are escaped.
              const before = state.out
              state.out = '|'
              state.render(cell, row, j)
              // markdown-it removes exactly one backslash per pipe before it parses the cell.
              state.out = before + state.out.slice(1).replaceAll('|', '\\|')
            })
            state.write(' |')
            state.ensureNewLine()
            if (!i) {
              state.write(`| ${Array.from({ length: row.childCount }, () => '---').join(' | ')} |`)
              state.ensureNewLine()
            }
          })
          state.closeBlock(node)
          state.inTable = false
        },
        // parse는 없음 — tiptap-markdown이 기본 Table 스펙의 parse(markdown-it)와 병합해 준다
      },
    }
  },
})
