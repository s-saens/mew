import { getUiLocale } from '@mew/ui/i18n-core'

export function formatTime(iso: string | null): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString(getUiLocale(), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}
