import type { IncomingMessage } from 'node:http'
import { canUse, unrestrictedFiles } from './access-policy.ts'
import { runAccountWorkspace } from './account-workspace.ts'
import { runRequestWorkspace, workspaceScopeAllowed } from './workspace-scope.ts'
import { resolveAuth, type RequestAuth } from './reqAuth.ts'
import { pathsForWorkspace, workspaceContext, workspacePaths } from './paths.ts'
import { requestIp } from './change-ip.ts'
import { repositoryInfo, repositoryLog, workingTreeDetail, workingTreeFileDiff } from './gitWorkbench.ts'
import type { LiveResource } from '../shared/live-updates.ts'
import type { LiveSource } from './live-socket.ts'

function text(value: unknown, empty = false): value is string { return typeof value === 'string' && value.length <= 4096 && (empty || !!value) && !value.includes('\0') }
function valid(resource: LiveResource) {
  if (!resource || typeof resource !== 'object') return false
  if (resource.kind === 'git' || resource.kind === 'git-diff') return text(resource.project) && text(resource.path, true) && (resource.kind !== 'git-diff' || text(resource.file))
  return false
}
function permitted(auth: RequestAuth, resource: LiveResource): boolean {
  if (!auth.email || auth.mustChangePassword) return false
  return canUse(auth, 'git') && unrestrictedFiles(auth, resource.project)
}

export function createLiveSource(req: IncomingMessage, resource: LiveResource, getAuth = resolveAuth): LiveSource {
  if (!valid(resource)) throw new Error('지원하지 않는 구독입니다.')
  const auth = getAuth(req)
  return runRequestWorkspace(req, auth, () => {
    if (!permitted(auth, resource)) throw new Error('구독 권한 또는 프로젝트를 확인하세요.')
    const scope = { ...(workspaceContext.getStore() ?? pathsForWorkspace(workspacePaths.root, auth.email)) }
    const ip = requestIp(req)
    const allowed = () => {
      const current = getAuth(req)
      if (current.email !== auth.email) return false
      if (scope.explicit) return workspaceScopeAllowed(scope, current) && workspaceContext.run(scope, () => permitted(current, resource))
      return runAccountWorkspace(current.email, () => workspacePaths.root === scope.root && workspacePaths.docsRoot === scope.docsRoot && permitted(current, resource))
    }
    return {
      // Git IP attribution is per viewer.
      key: JSON.stringify([auth.email, scope.root, scope.docsRoot, resource, resource.kind === 'git' ? ip : null]),
      interval: 2000,
      allowed,
      read: () => workspaceContext.run(scope, async () => {
        if (resource.kind === 'git') {
          const info = await repositoryInfo(resource.project, resource.path)
          if (!info.repository) return { info, commits: [], workingTree: { files: [] } }
          const [commits, workingTree] = await Promise.all([repositoryLog(resource.project, resource.path), workingTreeDetail(resource.project, resource.path, ip)])
          return { info, commits, workingTree }
        }
        const working = await workingTreeDetail(resource.project, resource.path)
        const file = working.files.find(item => item.path === resource.file)
        return { diff: file ? await workingTreeFileDiff(resource.project, resource.path, resource.file) : '', deleted: file?.status.includes('D') ?? false }
      }),
    }
  })
}
