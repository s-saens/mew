import { SelectField } from '@mew/ui'
import { useUiLocale } from '@mew/ui/i18n'
import type { UiLocale } from '@mew/ui/i18n-core'

/** Where a skill or connection is used. One choice replaces a scope, an on/off switch, and an inheritance reset. */
export type UsageReach = 'all' | 'here' | 'except' | 'off'

const copy: Record<UiLocale, Record<UsageReach | 'label', string>> = {
  en: { label: 'Use in', all: 'All projects', here: 'This project only', except: 'All except this project', off: 'Off' },
  ko: { label: '사용할 곳', all: '모든 프로젝트', here: '이 프로젝트만', except: '이 프로젝트만 빼고', off: '사용 안 함' },
  ja: { label: '使う場所', all: 'すべてのプロジェクト', here: 'このプロジェクトのみ', except: 'このプロジェクト以外', off: '使わない' },
  'zh-CN': { label: '使用位置', all: '所有项目', here: '仅此项目', except: '除此项目外', off: '不使用' },
}

export const usageReach = (common: boolean, here: boolean): UsageReach => common ? here ? 'all' : 'except' : here ? 'here' : 'off'
export const reachUsage = (reach: UsageReach) => ({ common: reach === 'all' || reach === 'except', here: reach === 'all' || reach === 'here' })
export function useUsageCopy() { return copy[useUiLocale()] }

export function UsageSelect({ value, options = ['all', 'here', 'except', 'off'], disabled, onChange }: {
  value: UsageReach
  options?: readonly UsageReach[]
  disabled?: boolean
  onChange: (value: UsageReach) => void
}) {
  const text = useUsageCopy()
  return <div className="flex items-center gap-3 text-xs">
    <span className="shrink-0 text-ink-secondary" aria-hidden>{text.label}</span>
    <SelectField compact label={text.label} value={value} disabled={disabled} className="min-w-0 flex-1" onChange={next => onChange(next as UsageReach)} options={options.map(option => ({ value: option, label: text[option] }))} />
  </div>
}
