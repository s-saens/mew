import type { Editor } from '@tiptap/core'
import type { Transaction } from '@tiptap/pm/state'

export interface UploadedAsset {
  url: string
  name: string
  mimetype: string
}

export interface InsertUploadedFilesOptions {
  editor: Editor
  files: readonly File[]
  pos?: number
  focus?: boolean
  selectUploads: (files: File[]) => Promise<File[]>
  upload: (file: File) => Promise<UploadedAsset>
  isActive: () => boolean
  onClearError?: () => void
  onError: (err: unknown) => void
}

export function markdownForAsset(url: string, name: string, mimetype: string): string {
  const alt = name.replace(/\.[^.]+$/, '')
  if (mimetype.startsWith('image/')) return `![${alt}](${url})`
  if (mimetype.startsWith('audio/')) return `<audio src="${url}" controls></audio>`
  if (mimetype.startsWith('video/')) return `<video src="${url}" controls></video>`
  return `[${name}](${url})`
}

export function isInlineAssetMimetype(mimetype: string): boolean {
  return !mimetype.startsWith('image/') && !mimetype.startsWith('audio/') && !mimetype.startsWith('video/')
}

export async function insertUploadedFiles({
  editor,
  files,
  pos,
  focus = true,
  selectUploads,
  upload,
  isActive,
  onClearError,
  onError,
}: InsertUploadedFilesOptions): Promise<void> {
  if (files.length === 0 || !isActive()) return
  onClearError?.()

  let trackedPos: number | null = pos != null ? Math.max(0, Math.min(pos, editor.state.doc.content.size)) : null
  let lastWasInline = false

  const onTransaction = ({ transaction }: { transaction: Transaction }) => {
    if (trackedPos != null && transaction.docChanged) {
      trackedPos = Math.max(0, Math.min(transaction.mapping.map(trackedPos, 1), transaction.doc.content.size))
    }
  }

  editor.on('transaction', onTransaction)
  try {
    const selected = await selectUploads(Array.from(files))
    if (selected.length === 0 || !isActive()) return

    for (const file of selected) {
      if (!isActive()) return
      const { url, name, mimetype } = await upload(file)
      if (!isActive()) return

      const markdown = markdownForAsset(url, name, mimetype)
      const isInline = isInlineAssetMimetype(mimetype)
      const content = isInline && lastWasInline ? ` ${markdown}` : markdown
      const chain = editor.chain()
      if (focus) chain.focus()
      if (trackedPos != null) {
        const target = Math.max(0, Math.min(trackedPos, editor.state.doc.content.size))
        chain.insertContentAt(target, content).run()
      } else {
        chain.insertContent(content).run()
      }
      trackedPos = editor.state.selection.to
      lastWasInline = isInline
    }
  } catch (err) {
    if (isActive()) onError(err)
  } finally {
    editor.off('transaction', onTransaction)
  }
}
