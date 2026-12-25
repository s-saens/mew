export type PullRequestState = 'open' | 'draft' | 'merged' | 'closed'
export type PullRequestFilter = 'open' | 'closed'
export type PullRequestMergeMethod = 'merge' | 'squash' | 'rebase'
export type PullRequestAction = 'merge' | 'close' | 'reopen'

export interface PullRequest {
  number: number
  title: string
  state: PullRequestState
  author: string
  head: string
  base: string
  updatedAt: string
  url: string
}

export interface PullRequestList {
  repository: string
  defaultBranch: string
  /** Methods the repository allows; empty when the connected account cannot merge. */
  mergeMethods: PullRequestMergeMethod[]
  pulls: PullRequest[]
  more: boolean
}

export interface PullRequestFile { path: string; status: string; additions: number; deletions: number }

export interface PullRequestDetail extends PullRequest {
  body: string
  headSha: string
  /** GitHub computes this in the background; null means not known yet. */
  mergeable: boolean | null
  /** GitHub's mergeable_state, such as clean, dirty, blocked, behind, or unstable. */
  mergeState: string
  additions: number
  deletions: number
  changedFiles: number
  /** The first 100 changed files. */
  files: PullRequestFile[]
}

export interface PullRequestDraft { title: string; body: string; head: string; base: string; draft: boolean }
