import { useEffect, useRef, useState } from 'react'
import { prepMediaKind } from '../utils/agent-media-compress'
import { preparedMedia } from '../utils/compressImage'
import { AgentMediaPrepDialog } from './AgentMediaPrepDialog'

export function useEditorMediaPreparation(scope: string) {
  const [batch, setBatch] = useState<{ scope: string; files: File[]; resolve: (files: File[]) => void } | null>(null)
  const pending = useRef<typeof batch>(null)
  if (batch && batch.scope !== scope) setBatch(null)
  useEffect(() => {
    return () => {
      pending.current?.resolve([])
      pending.current = null
    }
  }, [scope])
  function prepareMedia(files: File[]) {
    if (!files.some(file => prepMediaKind(file))) return Promise.resolve(files)
    return new Promise<File[]>(resolve => {
      pending.current?.resolve([])
      pending.current = { scope, files, resolve }
      setBatch(pending.current)
    })
  }
  function finish(files: File[]) {
    if (!batch || pending.current !== batch) return
    files.forEach(file => preparedMedia.add(file))
    batch.resolve(files)
    pending.current = null
    setBatch(null)
  }
  return { prepareMedia, dialog: batch?.scope === scope && <AgentMediaPrepDialog files={batch.files} onConfirm={finish} onCancel={() => finish([])} /> }
}

