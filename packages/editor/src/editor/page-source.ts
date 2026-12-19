// Reapply an edit to the source when the edited line and every preceding
// character agree with the serializer. Never infer a position across a
// normalized region, where identical text may refer to another block.
export function pageSource(raw: string, before: string, after: string) {
  if (before === raw) return after
  if (before === after) return raw
  let start = 0
  while (start < before.length && before[start] === after[start]) start++
  let end = before.length, nextEnd = after.length
  while (end > start && nextEnd > start && before[end - 1] === after[nextEnd - 1]) {
    end--
    nextEnd--
  }
  const newline = before.indexOf('\n', end)
  if (newline < 0 || !raw.startsWith(before.slice(0, newline + 1))) return after
  return raw.slice(0, start) + after.slice(start, nextEnd) + raw.slice(end)
}
