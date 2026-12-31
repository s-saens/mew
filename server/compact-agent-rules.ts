import { buildDeployDefaultGuidance, gitWorkingGuidance, guidanceOptions } from '../shared/agent-guidance.ts'
import { skillUsageGuidance } from './agent-guidance.ts'

// Only replace whole known defaults. Custom, quoted and damaged text must survive intact.
const introBody = (boot: string) => `You are working through mew. This is application context, not a replacement for user requests or existing project instructions.

${skillUsageGuidance}

- ${boot}
- Scan wiki paths and frontmatter descriptions. Search other docs by path, heading, or text. Read only relevant current sections. MOC navigation and registration are optional.
- Report missing referenced paths and stay in the current project.`
const intro = introBody('Before work, follow project instructions and Documents entrypoints. Read root README.md only if no agent entrypoint exists or overview/setup is needed.')
const formerIntroBase = introBody('Before work, follow project instructions, read the project README, and use Documents entrypoints.')
const currentIntroTail = `Follow project documentation ownership and decisions. Keep the project’s folder structure and policies. Preserve historical sources. Avoid recursively loading docs, archives, or raw history. Keep secrets and temporary debug logs out of docs.`
const currentIntro = `${intro}\n\n${currentIntroTail}`
const priorCurrentIntro = `${formerIntroBase}\n\n${currentIntroTail}`
const formerIntro = `${formerIntroBase}

Follow existing documentation ownership and decision records. Do not recursively load documents, archives, or raw history. Do not impose another organization’s folder structure or policies.

Preserve historical sources; keep secrets and temporary debugging logs out of docs.`
const currentRecorder = `**Change intent recorder**

- Record the task purpose and explicit paths before an authorized commit, after required canonical doc updates. Record the same hint when finishing with uncommitted changes.
- Include only pending files changed solely for this task and checks actually run. Exclude secrets and private conversation. Do not add source comments solely for commit summaries.
- Ensure hints match the diff. They are advisory, provide no commit authorization, and do not replace diff verification. Skip if the recorder is unavailable or the folder is outside Git.`
const formerRecorder = `Before an authorized commit, record a brief task purpose and explicit changed file paths using the supplied Change intent recorder, after any required canonical documentation updates. When leaving changes uncommitted, record the same hint at task completion. Record only files whose pending changes belong to this task; omit files containing unrelated edits. Record only checks actually performed; never include secrets or private conversation. Do not add source comments solely for commit summaries. Intent hints are advisory, must match actual changes, and do not authorize commits or replace diff verification. If the recorder is unavailable or the folder is not a Git repository, continue without it.`

const reportSkills = 'Skip skill announcements unless required; if used, end with 1 unique line: "Used skills: <names>" (ko: "사용된 스킬: <names>").'
const discovery = `Follow project rules, structure, owners, decisions; stay in-project; report missing refs. Read listed entries (skip root README.md unless listed or overview/setup needed).
Select current sections by wiki path/description or path/heading/text; MOCs optional; no recursive docs/archive/history reads. Keep history; no secrets/temp logs in docs.`
const intent = 'Record intent after required docs, before commit or uncommitted finish (skip outside Git/if unavailable): match diff; task-exclusive pending paths & actual checks only; no secrets, chat, summary-only comments.'
const git = 'Git: check branch/status first; use existing main checkout (even elsewhere), else stop & explain. New branch/worktree/auto-merge only on request. Preserve branches, worktrees, dirty/untracked work; never auto-stash/reset/clean/overwrite/delete.'
const execution = 'Build/deploy only on current request (overrides saved rules; Command Button ok). Run applicable type, test, lint, doc checks.'

export function routeDefaultProse(text: string, start: string[], changes: string[], finish: string[], isolated = false) {
  const workflow = isolated
    ? 'Git: check branch and status first. Work only in the assigned slot. Preserve other changes and stay on the assigned checkout. Honor the commit preference. Mew handles integration.'
    : git
  switch (text.replaceAll('\r\n', '\n')) {
    case currentIntro: case priorCurrentIntro: case formerIntro:
      start.push(reportSkills, discovery)
      break
    case currentRecorder: case formerRecorder:
      finish.push(intent)
      break
    case `${gitWorkingGuidance}\n\n${buildDeployDefaultGuidance}`:
      changes.unshift(workflow)
      start.push(execution)
      break
    case `${gitWorkingGuidance}\n\n${buildDeployDefaultGuidance}\n\n${skillUsageGuidance}`:
      changes.unshift(workflow)
      start.push(execution, reportSkills)
      break
    default:
      start.push(text)
  }
}

export const compactPresets = new Map<string, string>([
  [guidanceOptions.language.ko, 'Reply in Korean.'],
  [guidanceOptions.language.en, 'Reply in English.'],
  [guidanceOptions.language.ja, 'Reply in Japanese.'],
  [guidanceOptions.language.zh, 'Reply in Simplified Chinese.'],
  [guidanceOptions.language.mew, 'Reply in user message language.'],
  [guidanceOptions.detail.concise, 'Concise replies: results & essentials.'],
  [guidanceOptions.detail.detailed, 'Detailed replies: reasoning & checks.'],
  [guidanceOptions.subagents.explicit, 'Subagents only on explicit request.'],
  [guidanceOptions.subagents.never, 'No subagents; complete in main agent.'],
  [guidanceOptions.commit.always, 'Commit task files per completed change.'],
  [guidanceOptions.commit.requested, 'Commit only on request.'],
  [guidanceOptions.commitLanguage.en, 'Commit: English title/body; keep repo prefixes/style.'],
  [guidanceOptions.commitLanguage.ko, 'Commit: Korean title/body; keep repo prefixes/style.'],
  [guidanceOptions.commitLanguage.ja, 'Commit: Japanese title/body; keep repo prefixes/style.'],
  [guidanceOptions.commitLanguage.zh, 'Commit: Simplified Chinese title/body; keep repo prefixes/style.'],
  [guidanceOptions.documentLanguage.ko, 'Docs/instruction files: Korean (explicit/project/file langs prevail).'],
  [guidanceOptions.documentLanguage.en, 'Docs/instruction files: English (explicit/project/file langs prevail).'],
  [guidanceOptions.documentLanguage.ja, 'Docs/instruction files: Japanese (explicit/project/file langs prevail).'],
  [guidanceOptions.documentLanguage.zh, 'Docs/instruction files: Simplified Chinese (explicit/project/file langs prevail).'],
  [guidanceOptions.testing.required, 'Tests: add/update for behavior changes, regression tests for fixes (docs-only exempt); run relevant tests within limits; report blockers & verified passes only.'],
  [guidanceOptions.codeQuality.required, 'Code: small single-purpose units, clear names/flow, explicit interfaces/deps/errors; isolate UI/I/O & reuse; avoid duplication, dead/speculative code, size caps, excess wrappers, unrelated rewrites.'],
  [guidanceOptions.debugger.enabled, 'Debug: if logs/tests fall short, use available debugger (within perms) for vars/stack; disconnect & clean temp processes.'],
  [guidanceOptions.documentation.required, 'Code/feature/config/ops changes -> update canonical docs now; link affected usage/impl/ops contracts.'],
  [guidanceOptions.decisionRecords.required, 'Major arch/tech/shared-contract changes or reversals -> project ADR (context, decision, alternatives, rationale, consequences, status); link & keep superseded (routine edits exempt).'],
  [guidanceOptions.workRecords.required, 'Existing work log: purpose, behavior, checks, results, limits; separate local vs deployed/applied; link contracts (skip routine prose).'],
  [guidanceOptions.documentWriting.required, 'Style: concise, reader-focused, project lang/format; keep facts, conditions, code, links, uncertainty; no invented results or unrelated rewrites.'],
  [guidanceOptions.documentStructure.required, 'Structure: group by topic/audience in project layout; separate contracts, guides, decisions, history; 1 owner/fact (link); clear names/headings; split for discovery/upkeep (no arbitrary caps/fragmentation).'],
  [guidanceOptions.documentDescriptions.required, 'Frontmatter description: nonempty (subject/scope) on new/changed .mew/wiki/, .mew/docs/, wiki/ MD; update on scope/status change; omit elsewhere (incl. root README.md, public docs/); keep project metadata/rules.'],
  [guidanceOptions.documentLinks.required, 'Moves/renames (files/headings): fix inbound links & anchors now (project style; MOCs optional).'],
  [guidanceOptions.documentChecks.required, 'Doc checks: run allowed metadata/link/format checks (else inspect changed metadata & local links); report checks, failures, blockers.'],
])
