/** Shared types for Mew's adaptive warm Git worktree pool. */

export type WorktreeBootstrapStrategy = 'warm-reuse' | 'reflink' | 'symlink' | 'none'

export type LandingPhase = 'writing' | 'interrupted' | 'queued' | 'verifying' | 'repairing' | 'publishing'
  | 'integrated' | 'waiting' | 'attention'

export type LandingSummary = {
  id: string
  phase: LandingPhase
  reason?: string
  checks: number
  repairs: number
  commit?: string
}

export type WorktreeSlotOverlap = {
  slotId: string
  files: string[]
  /** The shared files whose edits would not merge cleanly as they are now. */
  conflicts?: string[]
}

/** Why no slot could be reserved. Only `pool_full` can pass by waiting. */
export type WorktreeSlotFailure = 'no_space' | 'no_permission' | 'setup' | 'pool_full'

/** Why finished work is still waiting outside the primary checkout. It is retried until it lands. */
export type WorktreeSlotBlock = {
  reason: 'conflict' | 'main_changes' | 'main_busy' | 'manual'
  files: string[]
}

export type WorktreeSlotStatus = {
  lease?: string
  landing?: LandingSummary
  slotId: string
  slotIndex: number
  path: string
  state: 'idle' | 'in_use'
  ownerTabId?: string
  ownerAccount?: string
  baseRef: string
  baseCommit: string
  headCommit: string
  dirty: boolean
  changedFiles: string[]
  aheadCommits: number
  portOffset: number
  bootstrapStrategy: WorktreeBootstrapStrategy
  bootstrapMs: number
  bootstrapLinked: string[]
  /** True while node_modules links to the primary checkout's packages and the install guard is on PATH. */
  installGuardActive?: boolean
  overlappingSlots: WorktreeSlotOverlap[]
  acquiredAt?: number
  /** The server lands finished work by itself, so the slot needs no attention unless it is `blocked`. */
  autoLand?: true
  blocked?: WorktreeSlotBlock
}

export type WorktreeTouchOverlap = {
  file: string
  slots: string[]
}

export type WorktreePoolSummary = {
  /** False when the account cannot land its own work. */
  autoIsolate?: boolean
  verifiedLanding?: boolean
  supported: boolean
  reason?: string
  primaryRoot: string
  defaultBranch: string | null
  headCommit: string | null
  gitignoreProtected: boolean
  primaryDirtyFiles: string[]
  maxSlots: number
  slots: WorktreeSlotStatus[]
  overlaps: WorktreeTouchOverlap[]
}

export type WorktreeAcquireRequest = {
  mode?: 'lazy' | 'isolated'
  tabId?: string
  mainBusy?: boolean
  ensureGitignore?: boolean
  baseRef?: string
}

export type WorktreeAcquireResult = {
  /** False when the work should stay in the primary checkout; `reason` says why. */
  isolated: boolean
  reason: 'main_available' | 'main_busy' | 'primary_dirty' | 'pool_busy' | 'requested'
  cwd: string
  slot?: WorktreeSlotStatus
  durationMs: number
}

export type WorktreeSlotDiffFile = {
  path: string
  status: string
  additions: number
  deletions: number
  /** True when the change is only in slot commits, which always land as a whole. */
  committed?: boolean
  /** True when an untracked file matches common temporary/debug artifact patterns. */
  risky?: boolean
  riskReason?: string
}

export type WorktreeSlotDiff = {
  slotId: string
  baseCommit: string
  headCommit: string
  files: WorktreeSlotDiffFile[]
  diff: string
  truncated: boolean
}

export type WorktreeIntegrateRequest = {
  lease?: string
  slotId: string
  squash?: boolean
  message?: string
  stageUncommitted?: boolean
  /** Uncommitted paths to land. The rest stay in the slot. Omit to land every uncommitted change. */
  files?: string[]
  verifyCommand?: string
  release?: boolean
}

export type WorktreeVerificationOutcome = {
  command: string
  ok: boolean
  durationMs: number
  outputTail: string
}

export type WorktreeIntegrateConflict = {
  files: string[]
  summary: string
  repairPrompt: string
}

export type WorktreeIntegrateResult = {
  ok: boolean
  strategy: 'fast-forward' | 'squash'
  mergedCommit?: string
  verified?: WorktreeVerificationOutcome
  conflict?: WorktreeIntegrateConflict
  released: boolean
  /** Unselected files still uncommitted in the slot after a landing. */
  remainingFiles?: string[]
  durationMs: number
}

export type WorktreePublishBranchResult = {
  slotId: string
  branch: string
  commit: string
}

export type WorktreeBriefRequest = {
  goal: string
  files: string[]
  slotId?: string
  excludeSlotIds?: string[]
  maxExcerptLines?: number
}

export type WorktreeBriefFileSummary = {
  path: string
  lines: number
  symbols: string[]
  /** Resolved 1-hop local relative imports (JS/TS via es-module-lexer). */
  imports?: string[]
  missing?: boolean
}

export type WorktreeBriefResult = {
  baseCommit: string
  brief: string
  files: WorktreeBriefFileSummary[]
  dependencies: Array<{ from: string; to: string }>
  lockedFiles: Array<{ file: string; slotId: string }>
  estimatedTokens: number
}

export type WorktreePruneResult = {
  pruned: string[]
  keptWarm: number
  durationMs: number
}

export type WorktreeDiffReviewNote = {
  filePath: string
  hunkHeader?: string
  lineNumber: number | null
  lineText: string
  note: string
}
