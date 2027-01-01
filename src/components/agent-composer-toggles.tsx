import type { PointerEvent as ReactPointerEvent, ReactNode, Ref } from 'react'
import { GitBranch, Hammer, Rocket } from 'iconoir-react'
import { HoverTipLayer, keepFocusOnPress, useToast } from '@mew/ui'
import { useI18n } from '../i18n'
import { useMobileKeyboard } from '../hooks/use-mobile-keyboard'
import type { AgentExecutionOptions } from '../../shared/agent-execution-options'

const copy = {
  ko: {
    worktree: '워크트리 작업',
    automatic: '메시지를 보내면 자동으로 작업을 격리합니다',
    worktreeUnsupported: 'Git 저장소에서만 워크트리 작업을 사용할 수 있습니다',
    worktreeInspect: '워크트리 변경 사항 확인',
    worktreeUncommitted: (count: number) => `커밋 안 된 변경 ${count}개 미포함`,
    worktreeCreating: '워크트리 생성 중…',
    worktreeRemoving: '워크트리 해제 중…',
    build: '빌드',
    deploy: '배포',
  },
  en: {
    worktree: 'Worktree isolation',
    automatic: 'Mew isolates work when you send a message',
    worktreeUnsupported: 'Worktree isolation is available only in Git repositories',
    worktreeInspect: 'Review worktree changes',
    worktreeUncommitted: (count: number) => `${count} uncommitted changes excluded`,
    worktreeCreating: 'Creating worktree…',
    worktreeRemoving: 'Leaving worktree…',
    build: 'Build',
    deploy: 'Deploy',
  },
  ja: {
    worktree: 'ワークツリー作業',
    automatic: 'メッセージ送信時に作業を自動で隔離します',
    worktreeUnsupported: 'ワークツリー作業は Git リポジトリでのみ使用できます',
    worktreeInspect: 'ワークツリーの変更を確認',
    worktreeUncommitted: (count: number) => `未コミットの変更 ${count} 件は含まれません`,
    worktreeCreating: 'ワークツリーを作成中…',
    worktreeRemoving: 'ワークツリーを解除中…',
    build: 'ビルド',
    deploy: 'デプロイ',
  },
  'zh-CN': {
    worktree: 'Worktree 隔离',
    automatic: '发送消息时自动隔离工作',
    worktreeUnsupported: '仅在 Git 仓库中可使用 Worktree 隔离',
    worktreeInspect: '查看 Worktree 变更',
    worktreeUncommitted: (count: number) => `不包含 ${count} 个未提交更改`,
    worktreeCreating: '正在创建 Worktree…',
    worktreeRemoving: '正在退出 Worktree…',
    build: '构建',
    deploy: '部署',
  },
} as const

export function worktreePendingLabel(locale: keyof typeof copy, active: boolean): string {
  const labels = copy[locale]
  return active ? labels.worktreeRemoving : labels.worktreeCreating
}

export type ComposerWorktreeToggle = {
  automatic?: boolean
  reservedOnSend?: boolean
  active: boolean
  supported: boolean
  disabled?: boolean
  pending?: boolean
  hasWork?: boolean
  uncommitted?: number
  onToggle: () => boolean | void | Promise<boolean | void>
}

export function AgentComposerToggles({
  children,
  containerRef,
  worktree,
  execution,
  onExecutionChange,
  disabled = false,
  floating = false,
}: {
  children?: ReactNode
  containerRef?: Ref<HTMLDivElement>
  worktree: ComposerWorktreeToggle
  execution: AgentExecutionOptions
  onExecutionChange: (value: AgentExecutionOptions) => void
  disabled?: boolean
  floating?: boolean
}) {
  const { locale } = useI18n()
  const labels = copy[locale]
  const keyboardOpen = useMobileKeyboard()
  const { toast, showToast } = useToast()

  const handlePointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    keepFocusOnPress(event)
    if (event.pointerType !== 'touch' || keyboardOpen) return
    const focused = event.currentTarget.ownerDocument.activeElement
    // Dismissing the keyboard can leave editing focus behind; another touch can reopen it.
    if (focused instanceof HTMLElement && (focused.isContentEditable || focused.matches('input, textarea'))) focused.blur()
  }

  const pendingLabel = worktreePendingLabel(locale, worktree.active && !worktree.reservedOnSend)
  const worktreeDisabled = disabled || worktree.automatic || worktree.disabled || !worktree.supported || !!worktree.pending
  const worktreeTip = worktree.automatic ? labels.automatic : !worktree.supported
    ? labels.worktreeUnsupported
    : worktree.pending
      ? pendingLabel
      : worktree.active && worktree.hasWork
        ? labels.worktreeInspect
        : (!worktree.active || worktree.reservedOnSend) && (worktree.uncommitted ?? 0) > 0
          ? `${worktree.reservedOnSend ? labels.automatic : labels.worktree + ' off'} · ${labels.worktreeUncommitted(worktree.uncommitted!)}`
          : worktree.reservedOnSend ? labels.automatic : `${labels.worktree} ${worktree.active ? 'on' : 'off'}`

  const buttonClass = (active: boolean) =>
    `flex h-6 w-7 items-center justify-center rounded-md transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-40 ${
      active
        ? 'bg-accent/15 text-accent hover:bg-accent/25'
        : 'text-ink-muted hover:bg-surface-raised hover:text-ink'
    }`

  return <>
    <div
      ref={containerRef}
      data-agent-composer-toggles
      className="pointer-events-auto grid grid-cols-[1fr_auto_1fr] items-center px-0.5"
    >
      <HoverTipLayer className={`flex items-center gap-1 justify-self-start ${floating ? 'mew-overlay-surface rounded-lg bg-surface/90 p-0.5 shadow-sm' : ''}`}>
        <div data-tip={worktreeTip} className="flex items-center">
          <button
            type="button"
            data-worktree-isolation-toggle
            aria-label={worktree.pending ? pendingLabel : labels.worktree}
            aria-pressed={worktree.active}
            aria-busy={worktree.pending || undefined}
            disabled={worktreeDisabled}
            onPointerDown={handlePointerDown}
            onClick={() => {
              const next = !worktree.active
              const result = worktree.onToggle()
              if (!worktree.hasWork) {
                void Promise.resolve(result).then((changed) => {
                  if (changed !== false) showToast(`${labels.worktree} ${next ? 'on' : 'off'}`)
                }).catch(() => {})
              }
            }}
            className={buttonClass(worktree.active)}
          >
            {worktree.pending ? (
              <span aria-hidden="true" className="agent-work-spinner" />
            ) : (
              <GitBranch width={15} height={15} aria-hidden="true" />
            )}
          </button>
        </div>
        {(['build', 'deploy'] as const).map((key) => {
          const Icon = key === 'build' ? Hammer : Rocket
          const label = labels[key]
          const active = execution[key]
          return (
            <div key={key} data-tip={`${label} ${active ? 'on' : 'off'}`} className="flex items-center">
              <button
                type="button"
                data-agent-execution-toggle={key}
                aria-label={label}
                aria-pressed={active}
                disabled={disabled}
                onPointerDown={handlePointerDown}
                onClick={() => {
                  const next = !active
                  onExecutionChange({ ...execution, [key]: next })
                  showToast(`${label} ${next ? 'on' : 'off'}`)
                }}
                className={buttonClass(active)}
              >
                <Icon width={15} height={15} aria-hidden="true" />
              </button>
            </div>
          )
        })}
      </HoverTipLayer>
      {children}
    </div>
    {toast}
  </>
}
