import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowUp, Brain, Xmark } from 'iconoir-react'
import { getFixedPopupLayout, useOverlayDismiss } from '@mew/ui'
import type { InlineAgentAnchor } from '@mew/editor/inline-agent'
import type { AgentChoice } from '../../shared/agent-choice'
import { useI18n } from '../i18n'
import { cachedAgentRuntimes, refreshAgentRuntimes } from '../utils/agentPickerCache'
import { useAgentChoiceCatalog } from '../hooks/use-agent-choice-catalog'
import { AgentChoiceControls } from './AgentChoiceFields'
import { AgentQuotaBattery } from './AgentQuotaBattery'
import { preferredRuntime } from '../utils/agent-runtime-options'

const copy = {
  ko: { ask: '이 위치에서 무엇을 할까요?', send: '에이전트로 실행', setup: '에이전트 설정에서 런타임을 설치하세요.' },
  en: { ask: 'What should the agent do here?', send: 'Run with agent', setup: 'Install a runtime in Agent setup.' },
  ja: { ask: 'ここで何をしますか？', send: 'エージェントで実行', setup: 'エージェント設定でランタイムをインストールしてください。' },
  'zh-CN': { ask: '希望智能体在此处做什么？', send: '使用智能体执行', setup: '请在智能体设置中安装运行时。' },
}

export default function InlineAgent({ anchor, account, filename, onClose, onSend }: {
  anchor: InlineAgentAnchor
  account: string
  filename: string
  onClose: () => void
  onSend: (text: string, choice: AgentChoice) => Promise<void>
}) {
  const { t, locale } = useI18n()
  const c = copy[locale] ?? copy.en
  const panel = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const [statuses, setStatuses] = useState(cachedAgentRuntimes)
  const [selected, setSelected] = useState<AgentChoice | null>(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const installed = new Set(statuses?.filter(item => item.installed && !item.installing && !item.removing && item.surface === 'acp').map(item => item.id))
  const runtime = statuses && preferredRuntime(statuses.filter(item => installed.has(item.id)))
  const choice = selected && installed.has(selected.runtime) ? selected : runtime ? { runtime, modelId: '' } : null
  const catalog = useAgentChoiceCatalog(choice)
  const model = catalog.displayModels.find(item => item.modelId === catalog.selected.model)?.name
  const ready = !!choice && !!text.trim() && !busy

  useEffect(() => {
    void refreshAgentRuntimes().then(setStatuses).catch(err => setError(String(err)))
  }, [])
  const dismiss = () => {
    onClose()
    if (anchor.coords()) anchor.focus()
  }
  useOverlayDismiss(!busy && dismiss, { outside: () => panel.current, closeOnEscape: event => !event.isComposing })

  useLayoutEffect(() => {
    const element = panel.current!
    const place = () => {
      const caret = anchor.coords()
      if (!caret) { onClose(); return }
      const { bounds, toStyle } = getFixedPopupLayout()
      const width = Math.max(0, Math.min(488, bounds.width - 16))
      const top = Math.max(bounds.top + 8, Math.min(bounds.bottom - 8, caret.top - 7))
      const bottom = Math.min(bounds.bottom - 8, Math.max(bounds.top + 8, caret.bottom + 7))
      const above = top - bounds.top - 8
      const below = bounds.bottom - bottom - 8
      const style = toStyle({
        width, left: Math.max(bounds.left + 8, Math.min(caret.left - 16, bounds.right - width - 8)),
        maxHeight: Math.max(0, above, below),
        ...(above > below ? { bottom: window.innerHeight - top } : { top: bottom }),
      })
      for (const key of ['width', 'left', 'maxHeight', 'top', 'bottom'] as const) {
        element.style[key] = style[key] === undefined ? '' : String(style[key]) + 'px'
      }
    }
    place()
    input.current?.focus({ preventScroll: true })
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    window.visualViewport?.addEventListener('resize', place)
    window.visualViewport?.addEventListener('scroll', place)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
      window.visualViewport?.removeEventListener('resize', place)
      window.visualViewport?.removeEventListener('scroll', place)
    }
  }, [anchor, onClose])

  const send = async () => {
    if (!ready || !choice) return
    if (!anchor.coords()) { onClose(); return }
    setBusy(true)
    try { await onSend(text.trim(), choice); onClose() }
    catch (err) { setError(err instanceof Error ? err.message : String(err)); setBusy(false) }
  }

  return createPortal(<div ref={panel} role="dialog" aria-label={c.send}
    className="mew-overlay-surface fixed z-[1100] overflow-y-auto overscroll-contain rounded-xl border border-edge-bright bg-surface text-ink shadow-2xl ring-1 ring-accent/25 focus-within:border-accent/60"
    onKeyDown={event => event.stopPropagation()}>
    <div className="flex items-center gap-2 px-2.5 pt-1 text-xs text-ink-secondary">
      <Brain width={16} height={16} className="shrink-0 text-accent" aria-hidden="true" />
      <span className="truncate font-medium">{filename}</span>
      {anchor.line && <span className="rounded bg-accent/10 px-1.5 font-mono text-accent">L{anchor.line}{anchor.column && `:${anchor.column}`}</span>}
      <div className="flex-1" />
      {choice && <AgentQuotaBattery runtime={choice.runtime} account={account} enabled model={model} />}
      <button type="button" disabled={busy} aria-label={t('common.close')} data-tip={t('common.close')} onClick={dismiss}
        className="grid size-7 shrink-0 place-items-center rounded-md hover:bg-surface-hover hover:text-ink">
        <Xmark width={16} height={16} />
      </button>
    </div>
    <textarea ref={input} rows={2} aria-label={c.ask} placeholder={c.ask} value={text} disabled={busy}
      className="block max-h-36 w-full resize-none bg-transparent px-3 py-1.5 text-sm leading-5 outline-none placeholder:text-ink-muted [field-sizing:content]"
      onChange={event => setText(event.target.value)}
      onKeyDown={event => {
        if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return
        event.preventDefault()
        void send()
      }} />
    {error && <div role="alert" className="px-3 py-1 text-xs text-danger">{error}</div>}
    <div className="flex items-end gap-2 border-t border-edge bg-surface-raised/50 p-2">
      {choice ? <AgentChoiceControls catalog={catalog} compact label={c.send} installed={installed} value={choice} onChange={setSelected} disabled={busy} />
        : <span role="status" className="mr-auto self-center text-xs text-ink-muted">{statuses ? c.setup : !error && t('common.loading')}</span>}
      <button type="button" disabled={!ready} aria-label={c.send} data-tip={c.send} onClick={() => void send()}
        className="grid size-8 shrink-0 place-items-center rounded-full bg-accent text-ink-on-accent transition-opacity hover:opacity-85 disabled:opacity-40 pointer-coarse:size-11">
        <ArrowUp width={18} height={18} strokeWidth={2} />
      </button>
    </div>
  </div>, document.body)
}
