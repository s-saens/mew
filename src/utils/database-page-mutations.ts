import type { DocumentPageMutation } from '../../shared/document-pages'

type Handler = {
  prepare(project: string, includeExternal?: boolean): Promise<() => void>
  apply(mutation: DocumentPageMutation, project: string): void | Promise<void>
  previewTitle?(project: string, path: string, title: string): (confirmedTitle?: string) => void
}
export function createDatabasePageMutationScope() {
  let handler: Handler | undefined
  let activeChanges: DocumentPageMutation[] | undefined

  function collectDatabasePageMutations(value: unknown): void {
    if (value && typeof value === 'object' && 'documentPageMutations' in value && Array.isArray(value.documentPageMutations)) activeChanges?.push(...value.documentPageMutations)
  }

  let queue: Promise<unknown> = Promise.resolve()

  function registerDatabasePageMutations(next: Handler): () => void {
    handler = next
    return () => { if (handler === next) handler = undefined }
  }

  function previewDatabasePageTitle(project: string, path: string, title: string): (confirmedTitle?: string) => void {
    return handler?.previewTitle?.(project, path, title) ?? (() => {})
  }

  /** Save drafts and pause autosave while a request moves files in this project. */
  async function withDocumentPageMutations<T>(project: string, run: () => Promise<T>, extract?: (value: T) => DocumentPageMutation | undefined): Promise<T> {
    const current = handler
    const execute = async () => {
      if (!current) return run()
      if (handler !== current) throw new Error('프로젝트가 변경되었습니다. 다시 시도하세요.')
      const release = await current.prepare(project, true)
      const changes: DocumentPageMutation[] = []
      activeChanges = changes
      try {
        const value = await run()
        const mutation = extract?.(value)
        if (mutation) changes.push(mutation)
        if (handler === current) for (const mutation of changes) await current.apply(mutation, project)
        return value
      } finally { activeChanges = undefined; release() }
    }
    const result = queue.then(execute, execute)
    queue = result.catch(() => {})
    return result
  }
  return { collectDatabasePageMutations, registerDatabasePageMutations, previewDatabasePageTitle, withDocumentPageMutations, withDatabasePageMutations: withDocumentPageMutations }
}

export const databasePageMutations = createDatabasePageMutationScope()
export const { collectDatabasePageMutations, registerDatabasePageMutations, previewDatabasePageTitle, withDatabasePageMutations } = databasePageMutations
