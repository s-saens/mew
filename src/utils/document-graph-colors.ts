/** Folder colour groups: the most populated folders (up to three levels deep) get distinct hues, the rest stay neutral (-1). */
export const GRAPH_GROUP_COLORS = 10

export function documentGraphColorGroups(paths: string[]): number[] {
  const keys = paths.map(path => path.split('/').slice(0, -1).slice(0, 3).join('/'))
  const counts = new Map<string, number>()
  for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1)
  const rank = new Map([...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, GRAPH_GROUP_COLORS).map(([key], index) => [key, index]))
  return keys.map(key => rank.get(key) ?? -1)
}

/** Golden-angle hue spacing keeps neighbouring ranks visually distinct. */
export function documentGraphGroupColor(group: number, fallback: string): string {
  return group < 0 ? fallback : `hsl(${Math.round(group * 137.5) % 360} 62% 60%)`
}
