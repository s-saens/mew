import type { DbColumn, DbRow } from '../types'

export type DbSort = { columnId: string; direction: 'ascending' | 'descending' }

const collatorCache = new Map<string, Intl.Collator>()
function getCollator(locale?: string): Intl.Collator {
  const key = locale ?? ''
  let collator = collatorCache.get(key)
  if (!collator) {
    if (collatorCache.size >= 16) collatorCache.clear()
    collator = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' })
    collatorCache.set(key, collator)
  }
  return collator
}

export function sortDatabaseRows(rows: DbRow[], column: DbColumn | undefined, sort: DbSort | null, locale?: string): DbRow[] {
  if (!column || !sort || rows.length <= 1) return rows
  const collator = getCollator(locale)
  const dir = sort.direction === 'ascending' ? 1 : -1
  const colId = column.id
  const colType = column.type
  const keyed = rows.map(row => {
    const value = row.cells[colId]
    const empty = value == null || value === '' || (Array.isArray(value) && value.length === 0)
    let num = Number.NaN
    let text = ''
    if (!empty) {
      if (colType === 'number') {
        const parsed = Number(value)
        if (Number.isFinite(parsed)) num = parsed
        else text = Array.isArray(value) ? value.join(', ') : String(value)
      } else if (colType === 'checkbox') {
        num = value === true || value === 'true' ? 1 : 0
      } else if (colType === 'date') {
        const str = String(value)
        const parsed = Date.parse(str)
        if (Number.isFinite(parsed)) num = parsed
        else text = str
      } else {
        text = Array.isArray(value) ? value.join(', ') : String(value)
      }
    }
    return { row, empty, num, text }
  })
  keyed.sort((a, b) => {
    if (a.empty || b.empty) return Number(a.empty) - Number(b.empty)
    let comparison: number
    if (!Number.isNaN(a.num) && !Number.isNaN(b.num)) comparison = a.num - b.num
    else comparison = collator.compare(a.text || String(a.row.cells[colId]), b.text || String(b.row.cells[colId]))
    return comparison * dir
  })
  return keyed.map(item => item.row)
}
