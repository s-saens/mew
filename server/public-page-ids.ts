import fs from 'node:fs'
import { projectRegistry } from './project-registry.ts'
import { reservedPublicPageSegment } from '../shared/app-route.ts'

/** Registry order keeps IDs stable: the first project keeps its name, later same-name projects get `-1`, `-2`, … */
export function publicProjectIds(projects: readonly { path: string; name: string }[]): Map<string, string> {
  const ids = new Map<string, string>()
  for (const project of projects) {
    const base = project.name.trim().replace(/[\s/\\?#%]+/g, '-').replace(/^[-._]+|-+$/g, '') || 'project'
    let id = base
    for (let suffix = 1; ids.has(id) || reservedPublicPageSegment(id); suffix++) id = `${base}-${suffix}`
    ids.set(id, project.path)
  }
  return ids
}

function registeredIds(): Map<string, string> {
  try { return publicProjectIds(projectRegistry.snapshot('')) } catch { return new Map() }
}

/** Canonical root of the project addressed by a public page ID. */
export function publicProjectRoot(id: string): string | null {
  const root = registeredIds().get(id)
  if (!root) return null
  try { return fs.realpathSync(root) } catch { return null }
}

/** Public page ID of a canonical workspace root, or null when the root is not a registered project. */
export function publicProjectId(workspace: string): string | null {
  for (const [id, root] of registeredIds()) {
    try { if (fs.realpathSync(root) === workspace) return id } catch { /* Missing project folders have no public address. */ }
  }
  return null
}
