import { PROJECT_UPLOAD_CHUNK_BYTES } from '../../shared/project-upload.ts'
import { getAppRuntime } from '../runtime/app-runtime.ts'
import { json } from './response.ts'
import type { createWorkspaceTransport } from './workspace-transport.ts'

type UploadTransport = Pick<ReturnType<typeof createWorkspaceTransport>, 'fetch' | 'upload'>
type Progress = (percent: number) => void

export async function uploadProjectFile<T>(
  transport: UploadTransport,
  endpoint: '/api/upload' | '/api/upload-into' | '/api/agent/attachments',
  file: File,
  fields: Record<string, string>,
  onProgress?: Progress,
): Promise<T> {
  function post(url: string, part: Blob, progress?: Progress) {
    const form = new FormData()
    for (const [key, value] of Object.entries(fields)) form.append(key, value)
    form.append('file', part, file.name)
    return progress ? transport.upload(url, form, progress) : transport.fetch(url, { method: 'POST', body: form })
  }

  if (file.size <= PROJECT_UPLOAD_CHUNK_BYTES || getAppRuntime().kind === 'demo') {
    return json<T>(await post(endpoint, file, onProgress))
  }

  const chunkEndpoint = endpoint + '/chunk'
  let uploadId: string | undefined
  let offset = 0
  try {
    while (offset < file.size) {
      const query = new URLSearchParams({ offset: String(offset), total: String(file.size) })
      if (uploadId) query.set('uploadId', uploadId)
      const end = Math.min(offset + PROJECT_UPLOAD_CHUNK_BYTES, file.size)
      const part = file.slice(offset, end, file.type)
      const response = await post(chunkEndpoint + '?' + query, part, onProgress && (percent => {
        const transferred = offset + part.size * percent / 100
        onProgress(Math.min(99, Math.floor(100 * transferred / file.size)))
      }))
      if (!response.ok) return await json<T>(response)
      if (end === file.size && response.status === 200) {
        const result = await json<T>(response)
        onProgress?.(100)
        return result
      }
      if (response.status !== 202 || end === file.size) break
      const next = await json<{ uploadId: string; offset: number }>(response)
      if (typeof next.uploadId !== 'string' || !next.uploadId || (uploadId && next.uploadId !== uploadId)) break
      uploadId = next.uploadId
      if (next.offset !== end) break
      offset = end
    }
    throw new Error('Invalid upload acknowledgement')
  } catch (error) {
    if (uploadId) {
      const query = new URLSearchParams({ uploadId })
      await transport.fetch(chunkEndpoint + '?' + query, { method: 'DELETE' }).catch(() => {})
    }
    throw error
  }
}
