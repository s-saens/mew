import type { ReactNode } from 'react'
import { Copy, EditPencil, Folder, FolderPlus, FolderSettings, GitBranch, Link, MultiplePagesPlus, PagePlus, PasteClipboard, Scissor, Star, Trash, Upload } from 'iconoir-react'
import { ActionMenu, ActionMenuItem } from '@mew/ui'
import { useI18n } from '../i18n'
import { publicShareCopy } from './public-share-copy'

export function FileActionMenu({
  x,
  y,
  onShowInFileBrowser,
  onRename,
  onDuplicate,
  onCopyClip,
  onCutClip,
  onPasteClip,
  onDownload,
  onDelete,
  onNewFile,
  onNewFolder,
  onUpload,
  onInitGit,
  onCreateSubproject,
  onAddFavorite,
  onOpenProject,
  publishing,
  onCopyPublicLink,
  pasteDisabled = false,
  onClose,
}: {
  x: number
  y: number
  onShowInFileBrowser?: () => void
  /** 루트(빈 공간) 메뉴에서는 대상 경로가 없어 undefined로 숨긴다 */
  onRename?: () => void
  /** 복제 — 파일에만 제공(폴더는 undefined로 숨긴다) */
  onDuplicate?: () => void
  onCopyClip?: () => void
  onCutClip?: () => void
  /** 클립보드에 담긴 항목이 있을 때만 제공 — 없으면 undefined로 숨긴다 */
  onPasteClip?: () => void
  onDownload?: ReactNode
  onDelete?: () => void
  onNewFile?: () => void
  onNewFolder?: () => void
  onUpload?: () => void
  onInitGit?: () => void
  onCreateSubproject?: () => void
  onAddFavorite?: () => void
  onOpenProject?: () => void
  /** Inline publishing control, rendered in place of a dialog */
  publishing?: ReactNode
  onCopyPublicLink?: () => void
  pasteDisabled?: boolean
  onClose: () => void
}) {
  const { t, locale } = useI18n()
  return <ActionMenu x={x} y={y} onClose={onClose} fileMenu>
    {onShowInFileBrowser && <ActionMenuItem icon={<Folder />} onClick={onShowInFileBrowser}>{t('fileExplorer.showInFileBrowser')}</ActionMenuItem>}
    {onRename && <ActionMenuItem icon={<EditPencil />} onClick={onRename}>{t('fileExplorer.rename')}</ActionMenuItem>}
    {onDuplicate && <ActionMenuItem icon={<MultiplePagesPlus />} onClick={onDuplicate}>{t('fileExplorer.duplicate')}</ActionMenuItem>}
    {onCopyClip && <ActionMenuItem icon={<Copy />} onClick={onCopyClip}>{t('fileExplorer.copy')}</ActionMenuItem>}
    {onCutClip && <ActionMenuItem icon={<Scissor />} onClick={onCutClip}>{t('fileExplorer.cut')}</ActionMenuItem>}
    {onPasteClip && <ActionMenuItem icon={<PasteClipboard />} onClick={onPasteClip} disabled={pasteDisabled}>{t('fileExplorer.paste')}</ActionMenuItem>}
    {onDownload}
    {publishing}
    {onCopyPublicLink && <ActionMenuItem icon={<Link />} onClick={onCopyPublicLink}>{publicShareCopy[locale].copyLink}</ActionMenuItem>}
    {onNewFile && <ActionMenuItem icon={<PagePlus />} onClick={onNewFile}>{t('sidebar.newFile')}</ActionMenuItem>}
    {onNewFolder && <ActionMenuItem icon={<FolderPlus />} onClick={onNewFolder}>{t('sidebar.newFolder')}</ActionMenuItem>}
    {onUpload && <ActionMenuItem icon={<Upload />} onClick={onUpload}>{t('fileExplorer.upload')}</ActionMenuItem>}
    {onCreateSubproject && <ActionMenuItem icon={<FolderSettings />} onClick={onCreateSubproject}>{t('fileExplorer.createSubproject')}</ActionMenuItem>}
    {onInitGit && <ActionMenuItem icon={<GitBranch />} onClick={onInitGit}>{t('fileExplorer.initGit')}</ActionMenuItem>}
    {onAddFavorite && <ActionMenuItem icon={<Star />} onClick={onAddFavorite}>{t('favorites.add')}</ActionMenuItem>}
    {onOpenProject && <ActionMenuItem icon={<Folder />} onClick={onOpenProject}>{t('fileExplorer.openProject')}</ActionMenuItem>}
    {onDelete && <ActionMenuItem icon={<Trash />} danger onClick={onDelete}>{t('fileExplorer.delete')}</ActionMenuItem>}
  </ActionMenu>
}
