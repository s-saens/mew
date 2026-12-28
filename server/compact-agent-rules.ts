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

const reportSkills = 'Unless required, skip skill announcements. If used, end with one localized “Used skills: <names>” line (ko “사용된 스킬: <names>”), unique names only.'
const discovery = `- Follow project rules, structure, doc owners and decisions. Read listed entries; skip root README.md unless listed or overview/setup needed. Report missing references. Stay in-project.
- Select current sections via wiki paths/descriptions or other paths/headings/text. MOC navigation/registration optional. No recursive docs/archive/history reads.
- Preserve history. Exclude secrets and temporary debug logs from docs.`
const intent = '- After required docs, record before approved commit or finishing uncommitted. Verify against diff. Only task-exclusive pending paths and actual checks. No secrets, chat or summary-only source comments. Skip outside Git or if unavailable.'
const git = '- Check Git branch/status first. Use existing main checkout even elsewhere. If unsafe/unavailable, stop and explain. Branch/worktree creation or auto-merge only on request. Preserve branches, worktrees and staged/unstaged/untracked work. Never auto-stash/reset/clean/overwrite/delete to switch.'
const execution = '- Build/deploy only on current request, overriding saved rules (top Command Button available). Run applicable type checks, tests, lint and doc checks.'

export function routeDefaultProse(text: string, start: string[], changes: string[], finish: string[]) {
  switch (text.replaceAll('\r\n', '\n')) {
    case currentIntro: case priorCurrentIntro: case formerIntro:
      start.push(reportSkills, discovery)
      break
    case currentRecorder: case formerRecorder:
      finish.push(intent)
      break
    case `${gitWorkingGuidance}\n\n${buildDeployDefaultGuidance}`:
      changes.unshift(git)
      start.push(execution)
      break
    case `${gitWorkingGuidance}\n\n${buildDeployDefaultGuidance}\n\n${skillUsageGuidance}`:
      changes.unshift(git)
      start.push(execution, reportSkills)
      break
    default:
      start.push(text)
  }
}

export const compactPresets = new Map<string, string>([
  [guidanceOptions.commit.always, 'Commit only task files per completed change.'],
  [guidanceOptions.commit.requested, 'Commit only on request.'],
  [guidanceOptions.commitLanguage.en, '- English commit title/body. Keep repo prefixes/style.'],
  [guidanceOptions.commitLanguage.ko, '- Korean commit title/body. Keep repo prefixes/style.'],
  [guidanceOptions.commitLanguage.ja, '- Japanese commit title/body. Keep repo prefixes/style.'],
  [guidanceOptions.commitLanguage.zh, '- Simplified Chinese commit title/body. Keep repo prefixes/style.'],
  [guidanceOptions.testing.required, '- Add/update automated tests for behavior changes, regression tests for fixes. Docs-only exempt. Run relevant tests before finishing within project limits. Report blockers and verified passes only.'],
  [guidanceOptions.codeQuality.required, '- Small single-purpose units. Clear names/flow, explicit interfaces/dependencies/errors. Split or isolate UI/I/O for clarity, testing or maintenance. Reuse where suitable. Avoid duplication, dead/speculative code, size caps, excess wrappers and unrelated rewrites.'],
  [guidanceOptions.debugger.enabled, '- If logs/tests fall short, use an available debugger within permissions. Inspect variables/stack at breakpoints. Disconnect and clean up temporary processes.'],
  [guidanceOptions.documentation.required, '- Code/feature/config/procedure changes → update canonical docs now. Link affected usage, implementation and operations contracts.'],
  [guidanceOptions.decisionRecords.required, '- Significant architecture/tech, shared contracts or reversals → project ADR format/location/numbering. Include context, decision, alternatives, rationale, consequences and status. Link and preserve superseded records. Routine edits exempt.'],
  [guidanceOptions.workRecords.required, '- Existing work log → implementation purpose, behavior, checks, results and limits. Separate local from deployed/applied. Link contracts. No duplicate log for routine prose.'],
  [guidanceOptions.documentWriting.required, '- Concise reader-focused project language/format. Preserve facts, conditions, code, links and uncertainty. No invented results or unrelated rewrites.'],
  [guidanceOptions.documentStructure.required, '- Group by topic/audience in project structure. Distinguish contracts, guides, decisions and history. Link one owner per fact. Clear names/headings. Split for discovery/upkeep. Avoid arbitrary limits or fragmentation.'],
  [guidanceOptions.documentDescriptions.required, '- New/changed Markdown in .mew/wiki/, .mew/docs/, wiki/ needs accurate nonempty frontmatter description covering subject/scope. Refresh on scope/status changes. Elsewhere (root README.md, public docs/ included) omit new discovery descriptions by default. Preserve project metadata/rules.'],
  [guidanceOptions.documentLinks.required, '- Moved/renamed docs or headings → repair inbound links and anchors now. Follow project link conventions. MOCs optional.'],
  [guidanceOptions.documentChecks.required, '- After edits run allowed metadata/link/format checks. No checker → inspect changed metadata and local links manually. Report checks, failures and blockers.'],
])
