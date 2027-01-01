import { useWorkspaceApi } from '../api/workspace-api-context'
import { createPortal } from 'react-dom'
import { DockGrip } from './DockWorkspace'
import { DockSettingsPanel } from './dock-settings-panel'
import { PanelCloseButton } from './panel-close-button'
import type { MobileDockPanel } from '../utils/mobile-dock'
import { uiText } from '@mew/ui/i18n-core'
import { useUiLocale } from '@mew/ui/i18n'
import { useEffect, useId, useRef, useState, type Ref } from 'react'
import { ArrowLeft, Bell, Emoji, EyeClosed, KeyCommand, Language, LayoutLeft, Microphone, NavArrowRight, Palette, Settings, Xmark } from 'iconoir-react'
import { SelectField, useOverlayDismiss } from '@mew/ui'
import { HoverTipLayer } from '@mew/ui/hover-tip-layer'

import { DEFAULT_SHORTCUTS, formatKeyCombo, resetAllBindings, resetBinding, setBinding, useShortcutBindings } from '@mew/shortcuts'
import { localizeShortcut, useI18n, type TranslationKey } from '../i18n'
import { DEFAULT_FONT_PREFERENCES, type FontPreferences } from '../utils/fontPreferences'
import { DEFAULT_THEME_PALETTE, type ThemeSettings } from '../utils/theme-color'
import { DictationSettings } from './dictation-settings'
import { LanguageSettings } from './language-settings'
import { ThemeSettingsPanel } from './theme-settings'
import type { MewcatSkinSelection } from '../utils/mewcatSkin'
import { MewcatSkinSettings } from './mewcat-skin-settings'
import { MewcatSizeSettings } from './mewcat-size-settings'
import { MewcatNotificationSettings } from './mewcat-notifications'
import { MewcatBreakSettings } from './mewcat-break'

export type SettingsSection = 'appearance' | 'language' | 'dictation' | 'notifications' | 'dock' | 'mewcat' | 'shortcuts' | 'ignore'
type Section = SettingsSection

interface SettingsModalProps {
  /** Fill the desktop dock panel instead of opening a popup. */
  docked?: boolean
  mewcatHostRef?: Ref<HTMLDivElement>
  mewcatRequest?: number
  sectionRequest?: { section: SettingsSection; id: number }
  dockAvailable?: readonly MobileDockPanel[]
  /** owner·manager만 숨김 목록 탭을 본다 — 모두의 트리를 바꾸는 전역 설정이라 */
  canEditIgnore: boolean
  /** Agent languages are part of the account's agent instructions, which need server file access. */
  canEditAgentLanguages?: boolean
  canDictate?: boolean
  fontPreferences: FontPreferences
  themeSettings: ThemeSettings
  mewcatSkin: MewcatSkinSelection
  onFontPreferencesChange: (fonts: FontPreferences) => void
  onThemeSettingsChange: (settings: ThemeSettings) => void
  onMewcatSkinChange: (skin: MewcatSkinSelection) => void
  onClose: () => void
}

const SECTION_LABEL: Record<Section, TranslationKey> = {
  appearance: 'settings.appearance',
  language: 'settings.language',
  dictation: 'settings.dictation',
  dock: 'settings.dock',
  notifications: 'settings.notifications',
  mewcat: 'settings.mewcat',
  shortcuts: 'settings.shortcuts',
  ignore: 'settings.ignoreList',
}

const SECTION_ICON: Record<Section, typeof Palette> = { appearance: Palette, language: Language, dictation: Microphone, notifications: Bell, dock: LayoutLeft, mewcat: Emoji, shortcuts: KeyCommand, ignore: EyeClosed }
const group = 'border-t border-edge pt-3 first:border-t-0 first:pt-0'
const iconButton = 'flex h-6 w-6 shrink-0 items-center justify-center rounded text-ink-secondary hover:bg-ink/10 hover:text-ink focus-visible:outline-2 focus-visible:outline-accent pointer-coarse:size-8'
const smallButton = 'rounded border border-edge-strong px-2 text-xs text-ink-secondary hover:bg-ink/10 hover:text-ink focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40'

/** Workspace appearance, languages, speech recognition, notifications, tools, shortcuts, and shared ignore rules. The width of its own box decides between one and two columns. */
export function SettingsModal({ docked = false, mewcatHostRef, mewcatRequest, sectionRequest, dockAvailable, canEditIgnore, canEditAgentLanguages = false, canDictate = false, themeSettings = { palette: DEFAULT_THEME_PALETTE, custom: [] }, fontPreferences, mewcatSkin, onFontPreferencesChange, onThemeSettingsChange = () => {}, onMewcatSkinChange, onClose }: SettingsModalProps) {
  useUiLocale()
  const [portalContainer, setPortalContainer] = useState<HTMLDivElement | null>(null)
  const initialSection: Section = sectionRequest?.id ? sectionRequest.section : mewcatRequest ? 'mewcat' : 'appearance'
  const [section, setSection] = useState<Section>(initialSection)
  // A narrow box begins with the category list; the selected section is a second screen.
  const [narrowSection, setNarrowSection] = useState<Section | null>(sectionRequest?.id || mewcatRequest ? initialSection : null)
  const panel = useRef<HTMLDivElement>(null)
  const categories = useRef<HTMLElement>(null)
  const { t } = useI18n()
  const sectionLabel = (id: Section) => t(SECTION_LABEL[id])
  const [previousMewcatRequest, setPreviousMewcatRequest] = useState(mewcatRequest)
  if (previousMewcatRequest !== mewcatRequest) {
    setPreviousMewcatRequest(mewcatRequest)
    if (mewcatRequest) {
      setSection('mewcat')
      setNarrowSection('mewcat')
    }
  }
  const [previousSectionRequestId, setPreviousSectionRequestId] = useState(sectionRequest?.id ?? 0)
  if (previousSectionRequestId !== (sectionRequest?.id ?? 0)) {
    setPreviousSectionRequestId(sectionRequest?.id ?? 0)
    if (sectionRequest?.id) {
      setSection(sectionRequest.section)
      setNarrowSection(sectionRequest.section)
    }
  }

  useEffect(() => { if (docked) panel.current?.focus({ preventScroll: true }) }, [docked])
  // Escape and Back keep a docked panel open, as they do for other panels.
  useOverlayDismiss(docked ? false : onClose, {
    closeOnBack: () => {
      if (!categories.current?.getClientRects().length) {
        setNarrowSection(null)
        return false
      }
      return true
    },
  })

  const sections: Section[] = [
    'appearance',
    'language',
    ...(canDictate ? (['dictation'] as Section[]) : []),
    'notifications',
    'dock',
    'mewcat',
    'shortcuts',
    ...(canEditIgnore ? (['ignore'] as Section[]) : []),
  ]

  const body = (
    <div className="@container flex h-full min-h-0 w-full text-ink">
      <nav ref={categories} className={`${narrowSection ? 'hidden @lg:flex' : 'flex'} w-40 shrink-0 flex-col gap-1 overflow-y-auto border-r border-edge p-2 @max-lg:w-full @max-lg:gap-1.5 @max-lg:border-r-0`}>
        {!docked && <div className="mb-1 flex min-h-8 items-center justify-between gap-2 px-2 text-sm font-semibold text-ink-bright">
          {t('settings.title')}
          <button
            type="button"
            onClick={onClose}
            className={`${iconButton} @lg:hidden`}
            aria-label={t('settings.close')}
          >
            <Xmark width={14} height={14} aria-hidden />
          </button>
        </div>}
        {sections.map((id) => {
          const Icon = SECTION_ICON[id]
          return <button
            key={id}
            type="button"
            onClick={() => {
              setSection(id)
              setNarrowSection(id)
            }}
            className={`flex min-h-8 items-center gap-2 rounded px-2 text-left text-xs hover:bg-ink/10 focus-visible:outline-2 focus-visible:outline-accent @max-lg:min-h-9 @max-lg:rounded-md @max-lg:border @max-lg:border-edge @max-lg:bg-surface/75 @max-lg:px-3 @max-lg:text-ink pointer-coarse:@max-lg:min-h-12 pointer-coarse:@max-lg:text-sm ${
              section === id ? '@lg:bg-ink/10 @lg:font-medium text-ink' : 'text-ink-secondary hover:text-ink'
            }`}
          >
            <Icon width={16} height={16} className="shrink-0" aria-hidden />
            <span className="min-w-0 flex-1 truncate">{sectionLabel(id)}</span>
            <NavArrowRight width={12} height={12} className="shrink-0 text-ink-muted @lg:hidden" aria-hidden />
          </button>
        })}
      </nav>

      <div className={`${narrowSection ? 'flex' : 'hidden @lg:flex'} min-h-0 min-w-0 flex-1 flex-col`}>
        <div className="flex items-center justify-between gap-2 min-h-9 border-b border-edge pr-2 pl-3 @max-lg:pl-2">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setNarrowSection(null)}
              className={`${iconButton} @lg:hidden`}
              aria-label={t('settings.back')}
            >
              <ArrowLeft width={14} height={14} aria-hidden />
            </button>
            <div className="truncate text-sm font-semibold text-ink-bright">{sectionLabel(section)}</div>
          </div>
          {!docked && <button
            type="button"
            onClick={onClose}
            className={iconButton}
            aria-label={t('settings.close')}
          >
            <Xmark width={14} height={14} aria-hidden />
          </button>}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {section === 'appearance' && (
            <AppearancePanel
              portalContainer={portalContainer}
              themeSettings={themeSettings}
              fonts={fontPreferences}
              onFontsChange={onFontPreferencesChange}
              onThemeSettingsChange={onThemeSettingsChange}
            />
          )}
          {section === 'language' && <LanguageSettings agent={canEditAgentLanguages} dictation={canDictate} portalContainer={portalContainer} />}
          {section === 'dictation' && <DictationSettings portalContainer={portalContainer} />}
          {section === 'notifications' && <div className={group}><MewcatNotificationSettings hasCat={mewcatSkin !== null} portalContainer={portalContainer} /></div>}
          {section === 'dock' && <DockSettingsPanel available={dockAvailable} portalContainer={portalContainer} />}
          {section === 'mewcat' && <div className="flex flex-col gap-3"><div className={group}><MewcatSkinSettings skin={mewcatSkin} onChange={onMewcatSkinChange} /></div><div className={group}><MewcatSizeSettings /></div><div className={group}><MewcatBreakSettings /></div></div>}
          {section === 'shortcuts' && <ShortcutsPanel />}
          {section === 'ignore' && <IgnorePanel />}
        </div>
      </div>
    </div>
  )

  if (docked) return <div ref={panel} role="region" aria-label={t('settings.title')} tabIndex={-1} className="mew-panel-surface flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-surface text-ink outline-none">
    <div data-dock-tab-bar className="flex h-9 shrink-0 items-center border-b border-edge bg-surface-deep">
      <HoverTipLayer className="contents">
        <DockGrip group="settings" />
        <h2 className="flex min-w-0 flex-1 items-center gap-1.5 truncate px-1 text-xs font-medium"><Settings width={14} height={14} className="shrink-0" aria-hidden />{t('settings.title')}</h2>
        <PanelCloseButton aria-label={t('settings.close')} onClick={onClose} />
      </HoverTipLayer>
    </div>
    <div className="min-h-0 flex-1">{body}</div>
  </div>

  return createPortal(
    <div ref={setPortalContainer} role="dialog" aria-modal="true" aria-label={t('settings.title')} style={{ zIndex: 'var(--layer-settings)' }} className="mew-dialog-overlay fixed inset-0 flex flex-col items-center justify-center bg-black/50" data-size="settings" onClick={onClose}>
      <div className="mew-dialog h-[70vh] w-full max-w-[740px] overflow-hidden rounded-xl border border-edge-bright bg-surface shadow-2xl max-md:h-full" onClick={(e) => e.stopPropagation()}>
        {body}
      </div>
      <div ref={mewcatHostRef} data-settings-mewcat-host className="contents" onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()} onKeyUp={event => event.stopPropagation()} />
    </div>, document.body
  )
}

const FONT_SUGGESTIONS = ['Noto Serif KR', 'IBM Plex Sans KR', 'IBM Plex Mono', 'Pretendard', 'Arial', 'Georgia', 'Menlo', 'Consolas']

// ── 화면: 테마·글꼴 ─────────────────────────────────────────────────────
function AppearancePanel({
  themeSettings,
  fonts,
  portalContainer,
  onFontsChange,
  onThemeSettingsChange,
}: {
  themeSettings: ThemeSettings
  fonts: FontPreferences
  portalContainer: HTMLElement | null
  onFontsChange: (fonts: FontPreferences) => void
  onThemeSettingsChange: (settings: ThemeSettings) => void
}) {
  useUiLocale()
  const { t } = useI18n()
  const fontId = useId()
  return (
    <div className="flex flex-col gap-3">
      <div className={group}><ThemeSettingsPanel value={themeSettings} onChange={onThemeSettingsChange} /></div>
      <div className={group}>
        <div className="text-xs font-semibold">{t('settings.fonts')}</div>
        <div className="mt-2 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-2">
          {(['ui', 'markdown', 'mono'] as const).map((kind) => (
            <div key={kind} className="contents">
              <label htmlFor={`${fontId}-${kind}`} className="text-xs font-medium text-ink-secondary">{t(`settings.font.${kind}`)}</label>
              <div className="min-w-0" style={{ fontFamily: kind === 'mono' ? 'var(--font-mono)' : kind === 'markdown' ? 'var(--mew-font-markdown)' : 'var(--font-sans)' }}>
                <SelectField id={`${fontId}-${kind}`} portalContainer={portalContainer} editable label={t(`settings.font.${kind}`)} value={fonts[kind]}
                  options={FONT_SUGGESTIONS.map((font) => ({ value: font, label: font }))}
                  onChange={(value) => onFontsChange({ ...fonts, [kind]: value })} />
              </div>
              <button
                type="button"
                onClick={() => onFontsChange({ ...fonts, [kind]: DEFAULT_FONT_PREFERENCES[kind] })}
                disabled={fonts[kind] === DEFAULT_FONT_PREFERENCES[kind]}
                className={`${smallButton} self-stretch`}
              >
                {t('common.reset')}
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

// ── 숨김 목록: 트리·검색에서 건너뛸 폴더·파일 이름 (전역, owner/manager 전용) ──
function IgnorePanel() {
  const { fetchIgnoreList, saveIgnoreList } = useWorkspaceApi()
  useUiLocale()
  const [names, setNames] = useState<string[] | null>(null)
  const [defaults, setDefaults] = useState<string[]>([])
  const [locked, setLocked] = useState<string[]>([])
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let alive = true
    fetchIgnoreList()
      .then((state) => {
        if (!alive) return
        setNames(state.names)
        setDefaults(state.defaults)
        setLocked(state.locked)
      })
      .catch((err) => alive && setError(err instanceof Error ? err.message : uiText("숨김 목록을 불러오지 못했습니다")))
    return () => {
      alive = false
    }
  }, [fetchIgnoreList])

  // 서버가 정규화한 결과(고정 항목 되넣기·중복 제거)를 그대로 화면에 반영한다 — 보낸 값이 아니라 저장된 값
  async function commit(next: string[]) {
    setBusy(true)
    setError(null)
    try {
      const state = await saveIgnoreList(next)
      setNames(state.names)
      setDefaults(state.defaults)
      setLocked(state.locked)
    } catch (err) {
      setError(err instanceof Error ? err.message : uiText("저장하지 못했습니다"))
    } finally {
      setBusy(false)
    }
  }

  function add(e: React.FormEvent) {
    e.preventDefault()
    const name = draft.trim()
    if (!name || !names) return
    if (names.includes(name)) {
      setError(uiText("이미 목록에 있습니다: {p0}", { p0: name }))
      return
    }
    setDraft('')
    void commit([...names, name])
  }

  if (!names) {
    return <div className={`${error ? 'select-text' : ''} text-sm text-ink-muted`}>{error ?? uiText("불러오는 중…")}</div>
  }

  const isLocked = (name: string) => locked.includes(name)
  const isDefault = names.length === defaults.length && names.every((n, i) => n === defaults[i])

  return (
    <div className="flex flex-col gap-2">
      <ul className="divide-y divide-edge">
        {names.map((name) => (
          <li key={name} className="flex items-center justify-between gap-2 py-1.5">
            <span className="min-w-0 flex-1 truncate font-mono text-sm text-ink">{name}</span>
            {isLocked(name) ? (
              <span
                className="rounded border border-edge-strong px-1.5 py-0.5 text-xs text-ink-muted"
                title={uiText("항상 숨김")}
              >
                {uiText("고정")}</span>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => void commit(names.filter((n) => n !== name))}
                className="rounded px-1.5 py-0.5 text-xs text-ink-muted hover:bg-surface-hover hover:text-danger disabled:opacity-40"
              >
                {uiText("지우기")}</button>
            )}
          </li>
        ))}
      </ul>

      <form onSubmit={add} className="flex items-center gap-2">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={uiText("숨길 폴더·파일 이름 (예: coverage)")}
          spellCheck={false}
          className="min-w-0 flex-1 rounded border border-edge-strong bg-surface px-2.5 py-1.5 font-mono text-sm text-ink outline-none placeholder:font-sans placeholder:text-ink-faint"
        />
        <button
          type="submit"
          disabled={busy || !draft.trim()}
          className="shrink-0 rounded bg-accent px-3 py-1.5 text-sm font-medium text-ink-on-accent hover:bg-accent-strong disabled:opacity-40"
        >
          {uiText("추가")}</button>
      </form>

      {error && <div className="select-text text-sm text-danger">{error}</div>}

      <div className="flex justify-end">
        <button
          type="button"
          disabled={busy || isDefault}
          onClick={() => void commit(defaults)}
          className={`${smallButton} min-h-7`}
        >
          {uiText("기본값으로")}</button>
      </div>
    </div>
  )
}

// ── 단축키: 전체 목록 + 키 재지정 ───────────────────────────────────────────
function ShortcutsPanel() {
  useUiLocale()
  const { locale, t } = useI18n()
  const bindings = useShortcutBindings()
  const [recordingId, setRecordingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const categories = [...new Set(DEFAULT_SHORTCUTS.map((s) => s.category))]

  function startRecording(id: string) {
    setError(null)
    setRecordingId(id)
  }

  function handleRecordKeyDown(id: string, e: React.KeyboardEvent) {
    e.preventDefault()
    e.stopPropagation()
    if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return
    if (e.key === 'Escape') {
      setRecordingId(null)
      return
    }
    const combo = formatKeyCombo(e)
    const result = setBinding(id, combo)
    if (!result.ok) {
      setError(result.error)
      return
    }
    setError(null)
    setRecordingId(null)
  }

  return (
    <div>
      {error && <div className="select-text mb-3 text-sm text-danger">{error}</div>}
      {categories.map((category) => (
        <div key={category} className="mb-3 last:mb-0">
          <div className="mb-1 text-xs font-semibold text-ink">{localizeShortcut(locale, category, category)}</div>
          <ul className="divide-y divide-edge">
            {DEFAULT_SHORTCUTS.filter((s) => s.category === category).map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-2 py-1.5">
                <span className="text-sm text-ink">{localizeShortcut(locale, s.id, s.label)}</span>
                <div className="flex items-center gap-1.5">
                  {recordingId === s.id ? (
                    <div
                      tabIndex={0}
                      ref={(el) => el?.focus()}
                      onKeyDown={(e) => handleRecordKeyDown(s.id, e)}
                      onBlur={() => setRecordingId(null)}
                      className="rounded border border-accent px-2 py-0.5 font-mono text-xs text-accent outline-none"
                    >
                      {t('settings.pressKey')}
                    </div>
                  ) : (
                    <kbd className="rounded border border-edge bg-surface-raised px-1.5 py-0.5 font-mono text-xs text-ink-secondary">
                      {bindings[s.id]}
                    </kbd>
                  )}
                  {s.editable && recordingId !== s.id && (
                    <button
                      type="button"
                      onClick={() => startRecording(s.id)}
                      className="rounded px-1.5 py-0.5 text-xs text-ink-muted hover:bg-surface-hover hover:text-ink"
                    >
                      {t('settings.reassign')}
                    </button>
                  )}
                  {s.editable && bindings[s.id] !== s.keys && recordingId !== s.id && (
                    <button
                      type="button"
                      onClick={() => resetBinding(s.id)}
                      className="rounded px-1.5 py-0.5 text-xs text-ink-muted hover:bg-surface-hover hover:text-ink"
                      title={uiText("기본값으로 되돌리기")}
                    >
                      {t('common.reset')}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      ))}

      <div className="mt-3 flex justify-end">
        <button
          type="button"
          onClick={resetAllBindings}
          className={`${smallButton} min-h-7`}
        >
          {t('settings.resetAll')}
        </button>
      </div>
    </div>
  )
}
