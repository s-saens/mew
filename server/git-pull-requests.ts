import type { PullRequest, PullRequestDetail, PullRequestList, PullRequestMergeMethod } from '../shared/git-pull-requests.ts'
import { GitConnectionError, gitConnections, type GitConnections } from './git-connections.ts'
import { gitRequestContext, providerRemote } from './git-execution.ts'
import { gitProvider } from './git-providers.ts'
import { GitWorkbenchError, repository } from './gitWorkbench.ts'

const PAGE_SIZE = 50
const MERGE_METHODS: readonly PullRequestMergeMethod[] = ['merge', 'squash', 'rebase']

interface GitHubPull {
  number: number; title: string; body?: string | null; state: string; draft?: boolean; merged_at?: string | null
  user?: { login: string } | null; updated_at: string
  head: { ref: string; sha: string }; base: { ref: string }
  mergeable?: boolean | null; mergeable_state?: string; additions?: number; deletions?: number; changed_files?: number
}
interface GitHubRepository {
  default_branch: string; permissions?: { push?: boolean }
  allow_merge_commit?: boolean; allow_squash_merge?: boolean; allow_rebase_merge?: boolean
}
interface GitHubFile { filename: string; status: string; additions: number; deletions: number }

function pullNumber(value: unknown): number {
  const number = Number(value)
  if (!Number.isSafeInteger(number) || number < 1) throw new GitWorkbenchError('PR 번호가 올바르지 않습니다')
  return number
}

function text(value: unknown, label: string, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new GitWorkbenchError(`${label} 확인하세요`)
  return value.trim()
}

/** Pull requests of the origin repository, using only the requesting Mew account's GitHub connection. */
export class GitPullRequests {
  private connections: GitConnections
  private request: typeof fetch
  constructor(connections: GitConnections = gitConnections, request: typeof fetch = fetch) {
    this.connections = connections
    this.request = request
  }

  // ponytail: origin (or the only remote) is the PR target; add a picker if fork → upstream PRs are needed.
  private async target(project: string, relPath: string): Promise<string> {
    const { git } = repository(project, relPath)
    const remotes = await git.getRemotes(true)
    const remote = remotes.find(item => item.name === 'origin') ?? (remotes.length === 1 ? remotes[0] : undefined)
    if (!remote?.refs.fetch) throw new GitWorkbenchError('PR을 보려면 GitHub 원격 저장소(origin)를 설정하세요')
    return providerRemote(remote.refs.fetch).path.replace(/\/$/, '').replace(/\.git$/, '')
  }

  private async call<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
    const owner = gitRequestContext.getStore()?.owner
    if (!owner) throw new GitConnectionError('Mew에 로그인하세요.', 403, 'forbidden')
    const provider = gitProvider()
    await this.connections.resolve(owner, provider.id, provider.host, provider.refresh)
    const { accessToken } = this.connections.require(owner, provider.id, provider.host)
    const response = await this.request(`https://api.github.com/repos/${path}`, {
      method: init.method ?? 'GET',
      headers: {
        Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', Authorization: `Bearer ${accessToken}`,
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
      signal: AbortSignal.timeout(20_000), redirect: 'error',
    }).catch(() => {
      // A write may have reached GitHub before the connection failed, so never suggest a blind retry.
      throw new GitConnectionError(init.method ? 'GitHub 응답을 확인하지 못했습니다. PR 상태를 새로고침해 확인하세요.' : 'GitHub에 연결하지 못했습니다. 다시 시도하세요.', 503, 'git-provider-unavailable')
    })
    if (response.ok) return await response.json() as T
    if (response.status === 401) throw new GitConnectionError('GitHub 연결이 만료되었습니다. 다시 로그인하세요.')
    const failure = await response.json().catch(() => null) as { message?: unknown; errors?: { message?: unknown; field?: unknown; code?: unknown }[] } | null
    if (response.status === 404) throw new GitConnectionError('GitHub에서 찾을 수 없습니다. 저장소 권한과 조직의 SSO 승인을 확인하세요.', 404, 'git-pull-not-found')
    const errors = Array.isArray(failure?.errors) ? failure.errors : []
    if (errors.some(item => item?.field === 'head' && item.code === 'invalid')) throw new GitConnectionError('GitHub에 이 브랜치가 없습니다. 먼저 Push하세요.', 409, 'git-pull-head-missing')
    if ([403, 405, 409, 422].includes(response.status)) {
      const reason = errors.map(item => item?.message).find(message => typeof message === 'string') ?? failure?.message
      throw new GitConnectionError(`GitHub: ${typeof reason === 'string' && reason ? reason.slice(0, 500) : response.status}`, response.status === 403 ? 403 : 409, 'git-pull-rejected')
    }
    throw new GitConnectionError('GitHub 요청에 실패했습니다. 잠시 후 다시 시도하세요.', 503, 'git-provider-unavailable')
  }

  private summary(repo: string, pull: GitHubPull): PullRequest {
    return {
      number: pull.number, title: pull.title,
      state: pull.merged_at ? 'merged' : pull.state === 'closed' ? 'closed' : pull.draft ? 'draft' : 'open',
      author: pull.user?.login ?? 'ghost', head: pull.head.ref, base: pull.base.ref, updatedAt: pull.updated_at,
      url: `https://github.com/${repo}/pull/${pull.number}`,
    }
  }

  async list(project: string, relPath: string, stateInput: unknown, pageInput: unknown): Promise<PullRequestList> {
    const state = stateInput === 'closed' ? 'closed' : 'open'
    const page = Math.max(1, Math.min(1000, Math.floor(Number(pageInput)) || 1))
    const repo = await this.target(project, relPath)
    const [info, pulls] = await Promise.all([
      this.call<GitHubRepository>(repo),
      this.call<GitHubPull[]>(`${repo}/pulls?state=${state}&sort=updated&direction=desc&per_page=${PAGE_SIZE}&page=${page}`),
    ])
    const allowed = { merge: info.allow_merge_commit, squash: info.allow_squash_merge, rebase: info.allow_rebase_merge }
    return {
      repository: repo, defaultBranch: info.default_branch,
      mergeMethods: info.permissions?.push ? MERGE_METHODS.filter(method => allowed[method] !== false) : [],
      pulls: pulls.map(pull => this.summary(repo, pull)), more: pulls.length === PAGE_SIZE,
    }
  }

  async detail(project: string, relPath: string, numberInput: unknown): Promise<PullRequestDetail> {
    const number = pullNumber(numberInput)
    const repo = await this.target(project, relPath)
    const [pull, files] = await Promise.all([
      this.call<GitHubPull>(`${repo}/pulls/${number}`),
      this.call<GitHubFile[]>(`${repo}/pulls/${number}/files?per_page=100`),
    ])
    return {
      ...this.summary(repo, pull), body: pull.body ?? '', headSha: pull.head.sha,
      mergeable: pull.mergeable ?? null, mergeState: pull.mergeable_state ?? 'unknown',
      additions: pull.additions ?? 0, deletions: pull.deletions ?? 0, changedFiles: pull.changed_files ?? files.length,
      files: files.map(file => ({ path: file.filename, status: file.status, additions: file.additions, deletions: file.deletions })),
    }
  }

  async create(project: string, relPath: string, input: Record<string, unknown>): Promise<{ number: number }> {
    const body = {
      title: text(input.title, 'PR 제목을', 256),
      head: text(input.head, '비교할 브랜치를', 255), base: text(input.base, '대상 브랜치를', 255),
      body: input.body === undefined || input.body === '' ? '' : text(input.body, 'PR 설명을', 65_536),
      draft: input.draft === true,
    }
    if (body.head === body.base) throw new GitWorkbenchError('대상 브랜치와 다른 브랜치에서 PR을 만드세요')
    const repo = await this.target(project, relPath)
    const pull = await this.call<GitHubPull>(`${repo}/pulls`, { method: 'POST', body })
    return { number: pull.number }
  }

  async act(project: string, relPath: string, input: Record<string, unknown>): Promise<void> {
    const number = pullNumber(input.number)
    const { action, method, sha } = input
    if (action === 'merge') {
      if (!MERGE_METHODS.includes(method as PullRequestMergeMethod)) throw new GitWorkbenchError('병합 방식을 선택하세요')
      // Pin the reviewed head: GitHub rejects the merge if someone pushed in the meantime.
      if (typeof sha !== 'string' || !/^[0-9a-f]{40,64}$/i.test(sha)) throw new GitWorkbenchError('커밋 해시가 올바르지 않습니다')
    } else if (action !== 'close' && action !== 'reopen') throw new GitWorkbenchError('지원하지 않는 PR 작업입니다')
    const repo = await this.target(project, relPath)
    if (action === 'merge') await this.call(`${repo}/pulls/${number}/merge`, { method: 'PUT', body: { merge_method: method, sha } })
    else await this.call(`${repo}/pulls/${number}`, { method: 'PATCH', body: { state: action === 'close' ? 'closed' : 'open' } })
  }
}

export const gitPullRequests = new GitPullRequests()
