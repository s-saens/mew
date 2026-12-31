import { useEffect, useId, useState } from 'react'
import type { EditorDrawingOptions } from '@mew/editor'
import { DialogFrame, LoadingIndicator } from '@mew/ui'
import { uiText } from '@mew/ui/i18n-core'
import { isDeviceAttachmentPath } from '../../shared/agent-attachment'
import { useWorkspaceApi } from '../api/workspace-api-context'
import { prepMediaKind, type ImageOutputType } from '../utils/agent-media-compress'
import { preparedMedia } from '../utils/compressImage'
import { AgentMediaPrepDialog } from './AgentMediaPrepDialog'
import { DeferredDrawingEditor } from './drawing/deferred-drawing-editor'
import { PanelCloseButton } from './panel-close-button'

type Props = EditorDrawingOptions & { projectRoot?: string; context?: 'document' | 'agent' }

export function AttachmentMediaEditor({ initialImage, ...props }: Props) {
  if (!initialImage) return <DeferredDrawingEditor {...props} />
  return <ExistingMedia key={initialImage.src} {...props} {...initialImage} />
}

function ExistingMedia({ src, name, projectRoot, onSave, onClose }: Props & { src: string; name: string }) {
  const api = useWorkspaceApi()
  const id = useId()
  const [file, setFile] = useState<File>()
  const [failed, setFailed] = useState(false)
  const url = new URL(src, location.href)
  const path = url.searchParams.get('path') ?? ''
  const project = url.searchParams.get('project')
  const filename = path.split('/').pop() || name
  const deviceManaged = url.origin === location.origin && url.pathname.endsWith('/api/agent/attachments/file')
    && isDeviceAttachmentPath(path) && /\.(png|jpe?g|webp)$/i.test(path)
  const managed = deviceManaged || (project && url.origin === location.origin && /\/api\/(raw|asset)$/.test(url.pathname)
    && /^(assets|\.mew\/(temp\/)?assets)\/[^/\\]+\.(png|jpe?g|webp)$/i.test(path))
  const preserveType: ImageOutputType | undefined = !managed ? undefined
    : /\.png$/i.test(path) ? 'image/png' : /\.webp$/i.test(path) ? 'image/webp' : 'image/jpeg'

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    async function load() {
      const response = await api.fetch(src, { signal })
      if (!response.ok) throw new Error()
      const blob = await response.blob()
      const input = new File([blob], filename, { type: blob.type })
      if (!prepMediaKind(input)) throw new Error()
      if (!signal.aborted) setFile(input)
    }
    void load().catch(() => { if (!signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [api, src, filename])

  if (!file) return <DialogFrame labelledBy={id} onClose={onClose} className="max-w-md">
    <div className="flex items-center gap-2 p-3 text-sm">
      <span id={id} className="flex-1 truncate">{filename}</span>
      {failed ? <span role="alert">{uiText('이미지를 추가하지 못했습니다.')}</span> : <LoadingIndicator />}
      <PanelCloseButton aria-label={uiText('닫기')} onClick={onClose} />
    </div>
  </DialogFrame>

  return <AgentMediaPrepDialog editing preserveType={preserveType} files={[file]} onCancel={onClose} onConfirm={async ([output]) => {
    if (output !== file) {
      preparedMedia.add(output)
      await onSave(output, managed ? async () => {
        const saved = deviceManaged
          ? await api.uploadAgentAttachment(output, undefined, path)
          : await api.uploadInto(output, path.slice(0, path.lastIndexOf('/')), project!, projectRoot, undefined, path)
        if (saved.relPath !== path) throw new Error(uiText('업로드 실패'))
      } : undefined)
    }
    onClose()
  }} />
}
