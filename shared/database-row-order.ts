/** Move one row id before another (null = to the end). Unknown ids leave the order unchanged. */
export function moveRowId(ids: readonly string[], rowId: string, beforeRowId: string | null): string[] {
  if (rowId === beforeRowId || !ids.includes(rowId) || (beforeRowId !== null && !ids.includes(beforeRowId))) return [...ids]
  const rest = ids.filter(id => id !== rowId)
  const at = beforeRowId === null ? rest.length : rest.indexOf(beforeRowId)
  rest.splice(at, 0, rowId)
  return rest
}

/** Arrange rows in the given id order and renumber `pos`; rows missing from the order keep their place after it. */
export function orderRows<T extends { id: string; pos: number }>(rows: readonly T[], rowIds: readonly string[]): T[] {
  const rank = new Map(rowIds.map((id, index) => [id, index]))
  return rows.map((row, index) => ({ row, index }))
    .sort((a, b) => (rank.get(a.row.id) ?? rowIds.length + a.index) - (rank.get(b.row.id) ?? rowIds.length + b.index))
    .map(({ row }, pos) => row.pos === pos ? row : { ...row, pos })
}
