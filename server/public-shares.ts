import fs from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { DATA_DIR, readJsonFile, writeFileAtomic } from './dataDir.ts'
import { assertNotServerDataPath, DEFAULT_PROJECT, isDeniedSegment, isSecretFile, projectRoot, resolveProjectPath, workspaceContext, workspacePaths } from './paths.ts'
import { resolveWorkspaceScope } from './workspace-scope.ts'
import { fileAccess, subtreeAccess } from './access-policy.ts'
import { getUser } from './auth.ts'
import type { RequestAuth } from './reqAuth.ts'
import type { PublicShare, PublicShareFile, PublicShareInfo, PublicShareMode } from '../shared/public-share.ts'
import type { TreeNode } from './tree.ts'
import { textFileVersion } from './text-file.ts'
import { broadcast } from './presence.ts'
import { newPublicCode, PUBLIC_CODE, publicNameProblem } from './public-addresses.ts'
import { publicFileSnapshot } from './public-file-updates.ts'

const STORE = path.join(DATA_DIR, 'public-shares.json')
const TOKEN = /^[A-Za-z0-9_-]{43}$/
const MAX_TEXT_BYTES = 10 * 1024 * 1024
const EXTRA_PRIVATE = new Set(['.git', '.ssh', '.gnupg', '.aws', '.kube', '.npmrc', '.netrc', '.pypirc', '.worktrees'])

export interface StoredShare extends Omit<PublicShare, 'url' | 'mode' | 'code' | 'name'> {
  mode: 'view' | 'edit' // Legacy edit grants stay read-only but still require edit permission over their scope.
  /** Current access level. Records without it predate public editing and allow viewing only.
   *  `off` keeps an unpublished record only to remember its custom address name. */
  access?: PublicShareMode | 'off'
  /** Short public address; records from before short addresses lack it until the owner requests their links. */
  code?: string
  /** Owner-chosen public address name. */
  name?: string
  project: string
  workspace: string
  root: string
  target: string
  creator: string
  creatorCreatedAt: number
}
interface Store { version: 1; shares: StoredShare[] }

export class PublicShareError extends Error {
  status: number
  code?: string
  constructor(message: string, status = 400, code?: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

export function missing(): never { throw new PublicShareError('Public link or file is unavailable.', 404) }
export function within(root: string, target: string): boolean {
  const relative = path.relative(root, target)
  return relative === '' || relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
}
export function privateSegment(segment: string): boolean {
  return isDeniedSegment(segment) || isSecretFile(segment) || EXTRA_PRIVATE.has(segment.toLowerCase())
}
export function relativePath(value: unknown): string {
  if (typeof value !== 'string' || value.length > 4096 || value.includes('\0') || value.includes('\\') || value.startsWith('/') || value.split('/').some(segment => segment === '..' || segment === '.' || privateSegment(segment))) {
    throw new PublicShareError('Invalid shared path.')
  }
  return value.split('/').filter(Boolean).join('/')
}
function load(): Store {
  const data = readJsonFile<Store>(STORE) ?? { version: 1, shares: [] }
  if (data.version !== 1 || !Array.isArray(data.shares) || data.shares.some(share => !share || !TOKEN.test(share.id) || share.code !== undefined && !PUBLIC_CODE.test(share.code) || share.name !== undefined && (typeof share.name !== 'string' || publicNameProblem(share.name) !== null) || !['f', 'd'].includes(share.type) || !['view', 'edit'].includes(share.mode) || !['workspace', 'root', 'target', 'creator', 'project', 'path'].every(key => typeof (share as unknown as Record<string, unknown>)[key] === 'string') || !Number.isFinite(share.creatorCreatedAt))) {
    throw new PublicShareError('Public link settings are unavailable.', 503)
  }
  return data
}
function save(data: Store): void { writeFileAtomic(STORE, JSON.stringify(data, null, 2) + '\n') }
export function accessOf(share: StoredShare): PublicShareMode {
  return share.access === 'edit' ? 'edit' : 'view'
}
export function toPosix(value: string): string { return value.split(path.sep).join('/') }
function external(share: StoredShare): PublicShare {
  const { id, type, path: relative } = share
  const key = share.name ?? share.code
  if (!key) throw new PublicShareError('Public address is unavailable.', 503)
  const url = '/' + encodeURIComponent(key)
  return { id, type, path: relative, mode: accessOf(share), url, code: share.code ?? null, name: share.name ?? null }
}

/** A published leaf page that later gained children lives at `name/_name.md`; keep its publication on the folder. */
function effective(share: StoredShare): StoredShare {
  if (share.type !== 'f' || !/\.md$/i.test(share.target) || fs.existsSync(share.target)) return share
  const folder = share.target.slice(0, -3)
  if (!fs.existsSync(path.join(folder, `_${path.basename(folder)}.md`))) return share
  return { ...share, type: 'd', target: folder, path: share.path.slice(0, -3) }
}
/** Live records with current page-folder paths. */
export function liveShares(): StoredShare[] { return load().shares.filter(share => share.access !== 'off').map(effective) }

function ownerShares(workspace: string, root: string): StoredShare[] {
  const data = load()
  const shares = data.shares.filter(share => share.access !== 'off' && share.workspace === workspace && share.root === root && belongsToOwner(share))
  const legacy = shares.filter(share => !share.code)
  if (legacy.length) {
    const taken = takenAddresses(data.shares)
    for (const share of legacy) {
      share.code = newPublicCode(taken)
      taken.add(share.code)
    }
    save(data)
  }
  return shares.map(effective)
}

/** Public links never follow a project-relative symlink, including intermediate directories. */
export function safeTarget(root: string, relative: string): string {
  const target = path.resolve(root, relative)
  if (!within(root, target)) missing()
  assertNotServerDataPath(target)
  let current = root
  for (const segment of relative.split('/').filter(Boolean)) {
    if (privateSegment(segment)) missing()
    current = path.join(current, segment)
    if (fs.lstatSync(current).isSymbolicLink()) missing()
  }
  if (fs.realpathSync(target) !== target) missing()
  return target
}

function currentRoot(project: string): { workspace: string; root: string } {
  const workspace = fs.realpathSync(workspacePaths.root)
  if (project === DEFAULT_PROJECT && !fs.existsSync(workspacePaths.docsRoot)) missing()
  const root = fs.realpathSync(projectRoot(project))
  if (!within(workspace, root) || path.relative(workspace, root).split(path.sep).some(privateSegment)) missing()
  return { workspace, root }
}

function requireOwner(auth: RequestAuth) {
  const owner = auth.email && getUser(auth.email)
  if (auth.role !== 'owner' || auth.mustChangePassword || !owner || owner.role !== 'owner' || owner.mustChangePassword) {
    throw new PublicShareError('Public link management requires the owner.', 403)
  }
  return owner
}

export function belongsToOwner(share: StoredShare): boolean {
  const user = getUser(share.creator)
  return user?.role === 'owner' && !user.mustChangePassword && user.createdAt === share.creatorCreatedAt
}

function allowed(auth: RequestAuth, project: string, relative: string, mode: PublicShareMode): boolean {
  return fileAccess(auth, project, relative).edit && subtreeAccess(auth, project, relative, mode === 'edit', false)
}

export function getPublicShare(auth: RequestAuth, project: string, input: unknown): PublicShare | null {
  requireOwner(auth)
  const relative = relativePath(input), { workspace, root } = currentRoot(project)
  if (!fileAccess(auth, project, relative).view) throw new PublicShareError('Access denied.', 403)
  const share = ownerShares(workspace, root).find(item => item.path === relative)
  return share ? external(share) : null
}

export function listPublicShares(auth: RequestAuth, project: string): PublicShare[] {
  requireOwner(auth)
  const { workspace, root } = currentRoot(project)
  return ownerShares(workspace, root).filter(share => fileAccess(auth, project, share.path).view).map(external)
}

/** Set one item's publication. With `descendants`, nested publications are removed so the whole subtree follows this setting. */
export function setPublicShare(auth: RequestAuth, project: string, input: unknown, mode: unknown, descendants: unknown = false): PublicShare | null {
  const user = requireOwner(auth)
  if (mode !== 'off' && mode !== 'view' && mode !== 'edit') throw new PublicShareError('Choose a public link permission.')
  const relative = relativePath(input), { workspace, root } = currentRoot(project)
  if (!fileAccess(auth, project, relative).edit) throw new PublicShareError('Access denied.', 403)
  const data = load(), matches = (share: StoredShare) => share.workspace === workspace && share.root === root && effective(share).path === relative && share.creator === auth.email && share.creatorCreatedAt === user.createdAt
  const existing = data.shares.find(matches)
  data.shares = data.shares.filter(share => !matches(share))
  if (descendants === true) {
    const folder = safeTarget(root, relative)
    data.shares = data.shares.flatMap(share => {
      const nested = effective(share).target
      if (share.workspace !== workspace || nested === folder || !within(folder, nested)) return [share]
      return share.name ? [{ ...share, access: 'off' as const }] : []
    })
  }
  if (mode === 'off') {
    // An unpublished item keeps only its custom name, so republishing reuses the chosen address.
    if (existing?.name) data.shares.push({ ...existing, access: 'off' })
    save(data); broadcast({ type: 'tree' }); return null
  }
  if (!allowed(auth, project, relative, mode)) throw new PublicShareError('The entire shared scope must allow the selected permission.', 403)
  const target = safeTarget(root, relative), stat = fs.statSync(target)
  if (!stat.isFile() && !stat.isDirectory()) throw new PublicShareError('Only files and folders can be shared.')
  // Check the ordinary resolver too, so aliases cannot lift its server data boundary.
  resolveProjectPath(project, relative)
  // Republishing after `off` issues fresh addresses so earlier copies of the random link stop working.
  const kept = existing && existing.access !== 'off' ? existing : undefined
  const share: StoredShare = {
    id: kept?.id ?? randomBytes(32).toString('base64url'), code: kept?.code ?? newPublicCode(takenAddresses(data.shares)),
    ...(existing?.name ? { name: existing.name } : {}),
    type: stat.isDirectory() ? 'd' : 'f', mode: 'view', access: mode, path: relative, project, workspace, root, target, creator: auth.email!, creatorCreatedAt: user.createdAt,
  }
  data.shares.push(share)
  save(data)
  broadcast({ type: 'tree' })
  return external(share)
}

function takenAddresses(shares: readonly StoredShare[]): Set<string> {
  return new Set(shares.flatMap(share => [share.code, share.name].filter((value): value is string => !!value)))
}

/** Set or clear the custom public address name of a published item. */
export function setPublicShareName(auth: RequestAuth, project: string, input: unknown, name: unknown): PublicShare {
  const user = requireOwner(auth)
  if (name !== null && typeof name !== 'string') throw new PublicShareError('Invalid address name.')
  const relative = relativePath(input), { workspace, root } = currentRoot(project)
  if (!fileAccess(auth, project, relative).edit) throw new PublicShareError('Access denied.', 403)
  const data = load()
  const share = data.shares.find(item => item.workspace === workspace && item.root === root && effective(item).path === relative && item.access !== 'off' && item.creator === auth.email && item.creatorCreatedAt === user.createdAt)
  if (!share) throw new PublicShareError('Publish this item first.', 409, 'not-published')
  const next = typeof name === 'string' ? name.trim().normalize('NFC') : ''
  if (next) {
    const problem = publicNameProblem(next)
    if (problem) throw new PublicShareError(problem === 'reserved' ? 'This address is reserved.' : 'Use 2-64 lowercase letters, digits, Korean or single hyphens.', 400, `name-${problem}`)
    if (next !== share.name && takenAddresses(data.shares).has(next)) throw new PublicShareError('This address is already in use.', 409, 'name-taken')
    share.name = next
  } else delete share.name
  share.code ??= newPublicCode(takenAddresses(data.shares))
  save(data)
  return external(share)
}

function scope<T>(type: unknown, id: unknown, action: (share: StoredShare, auth: RequestAuth) => T): T {
  if (typeof id !== 'string' || !TOKEN.test(id) || !['f', 'd'].includes(type as string)) missing()
  const share = load().shares.find(item => item.id === id && item.type === type && item.access !== 'off')
  if (!share) missing()
  return withShare(share, action)
}

/** Revalidate the publisher, roots and target, then run the action as the publisher in the share's workspace. */
export function withShare<T>(share: StoredShare, action: (share: StoredShare, auth: RequestAuth) => T): T {
  try {
    if (!belongsToOwner(share)) missing()
    const auth: RequestAuth = { role: 'owner', email: share.creator, mustChangePassword: false }
    const scope = resolveWorkspaceScope(auth, { workspacePath: share.workspace, projectPath: share.workspace })
    return workspaceContext.run(scope, () => {
      const current = currentRoot(share.project)
      if (current.workspace !== share.workspace || current.root !== share.root || safeTarget(share.root, share.path) !== share.target || !allowed(auth, share.project, share.path, share.mode === 'edit' ? 'edit' : accessOf(share))) missing()
      const stat = fs.statSync(share.target)
      if (share.type === 'f' ? !stat.isFile() : !stat.isDirectory()) missing()
      return action(share, auth)
    })
  } catch (error) {
    if (error instanceof PublicShareError) throw error
    missing()
  }
}

export function targetFor(share: StoredShare, auth: RequestAuth, input: unknown): { target: string; relative: string } {
  let relative: string
  try { relative = relativePath(input ?? '') } catch { missing() }
  if (share.type === 'f') {
    if (relative && relative !== path.basename(share.target)) missing()
    relative = ''
  }
  const projectPath = [share.path, relative].filter(Boolean).join('/')
  const target = safeTarget(share.root, projectPath)
  if (share.type === 'd' && !within(share.target, target) || share.type === 'f' && target !== share.target || !fileAccess(auth, share.project, projectPath).view) missing()
  return { target, relative }
}

export function publicShareInfo(type: unknown, id: unknown): PublicShareInfo {
  return scope(type, id, share => ({ name: path.basename(share.target), type: share.type, mode: 'view' }))
}

/** Visible children of a published folder path; `path` is relative to the share target. */
export function shareChildren(share: StoredShare, auth: RequestAuth, input: unknown): TreeNode[] {
  if (share.type !== 'd') missing()
  const { target, relative } = targetFor(share, auth, input)
  if (!fs.statSync(target).isDirectory()) missing()
  return fs.readdirSync(target, { withFileTypes: true }).flatMap(entry => {
    try {
      if (privateSegment(entry.name) || entry.isSymbolicLink()) return []
      const childPath = [relative, entry.name].filter(Boolean).join('/')
      const child = targetFor(share, auth, childPath)
      const stat = fs.statSync(child.target)
      if (!stat.isFile() && !stat.isDirectory()) return []
      return [{ name: entry.name, path: childPath, type: stat.isDirectory() ? 'dir' as const : 'file' as const, editable: false, ...(stat.isDirectory() ? { children: [] } : {}) }]
    } catch { return [] }
  }).sort((a, b) => a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1)
}

export function publicShareTree(type: unknown, id: unknown, input: unknown): TreeNode[] {
  return scope(type, id, (share, auth) => shareChildren(share, auth, input))
}

export function openFile(target: string): number {
  const descriptor = fs.openSync(target, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0))
  const stat = fs.fstatSync(descriptor)
  if (!stat.isFile() || stat.size > MAX_TEXT_BYTES) {
    fs.closeSync(descriptor)
    throw new PublicShareError(stat.size > MAX_TEXT_BYTES ? 'This file is too large for the public editor.' : 'File unavailable.', stat.size > MAX_TEXT_BYTES ? 413 : 404)
  }
  return descriptor
}
export function decodeText(content: Buffer): string {
  try {
    if (content.includes(0)) throw new Error('Binary')
    return new TextDecoder('utf-8', { fatal: true }).decode(content)
  } catch { throw new PublicShareError('This file cannot be opened as text.', 415) }
}

/** Read a stable text snapshot of an already validated file. */
export function readTextTarget(target: string): Omit<PublicShareFile, 'path' | 'name'> {
  const descriptor = openFile(target)
  try {
    const before = textFileVersion(target, fs.fstatSync(descriptor))
    const content = decodeText(fs.readFileSync(descriptor))
    const version = textFileVersion(target, fs.fstatSync(descriptor))
    if (before.tag !== version.tag) throw new PublicShareError('The file changed. Reload it.', 409, 'file-conflict')
    return { content, version }
  } finally { fs.closeSync(descriptor) }
}

export function publicShareSnapshot(type: unknown, id: unknown, input: unknown) {
  return scope(type, id, (share, auth) => {
    const { target, relative } = targetFor(share, auth, input)
    return publicFileSnapshot(target, { ...readTextTarget(target), path: relative, name: path.basename(target) })
  })
}

/** Open an already validated regular file without following a final symbolic link. */
export function openRawTarget(target: string): { descriptor: number; name: string; size: number } {
  const descriptor = fs.openSync(target, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0))
  const stat = fs.fstatSync(descriptor)
  if (!stat.isFile()) { fs.closeSync(descriptor); missing() }
  return { descriptor, name: path.basename(target), size: stat.size }
}

/** The route streams this descriptor, keeping validation and opening in the same synchronous scope. */
export function openPublicShareRaw(type: unknown, id: unknown, input: unknown): { descriptor: number; name: string; size: number } {
  return scope(type, id, (share, auth) => openRawTarget(targetFor(share, auth, input).target))
}

export function decoratePublicShares(project: string, nodes: TreeNode[]): TreeNode[] {
  try {
    const { workspace, root } = currentRoot(project)
    const sharedPaths = new Map(liveShares().filter(share => share.workspace === workspace && share.root === root && belongsToOwner(share)).map(share => [share.path, accessOf(share)]))
    const visit = (entries: TreeNode[]): TreeNode[] => entries.map(node => {
      const mode = sharedPaths.get(node.path)
      return { ...node, ...(mode ? { publicShare: mode } : {}), ...(node.children ? { children: visit(node.children) } : {}) }
    })
    return visit(nodes)
  } catch { return nodes }
}
