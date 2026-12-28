import type { MouseEventHandler } from 'react'
import { scopeOptionClass, scopeToggleClass } from './scope-toggle-styles'

export function ScopeToggle<Value extends string>({ label, value, options, onChange, disabled = false }: {
  label: string
  value: Value
  options: readonly { value: Value; label: string; onContextMenu?: MouseEventHandler<HTMLButtonElement> }[]
  onChange: (value: Value) => void
  disabled?: boolean
}) {
  return <div role="group" aria-label={label} data-scope-toggle className={scopeToggleClass}>
    {options.map((option, index) => <button key={option.value} type="button" aria-pressed={value === option.value} disabled={disabled}
      onClick={() => onChange(option.value)} onContextMenu={option.onContextMenu}
      onKeyDown={event => {
        if (disabled) return
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
        event.preventDefault()
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1
          : (index + (event.key === 'ArrowLeft' ? -1 : 1) + options.length) % options.length
        onChange(options[next].value)
        event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('button')[next]?.focus()
      }}
      className={scopeOptionClass(value === option.value)}>
      {option.label}
    </button>)}
  </div>
}
