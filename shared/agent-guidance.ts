import type { AgentCapacityRetrySettings } from './agent-capacity-retry.ts'

export const gitWorkingGuidance = `## Git workflow

- Before editing, inspect the branch and Git status. For ordinary tasks, use main in its existing checkout, even in another folder. If main is unavailable or unsafe, report the specific blocker and stop.
- Create task branches or worktrees or perform automatic merges only on explicit request. Preserve staged, unstaged, and untracked work and existing branches and worktrees. Never automatically stash, reset, clean, overwrite, or delete existing work to switch folders.
- Follow the separate commit preference. Push only on request. Apply these defaults in Git repositories, subject to explicit user requests and repository restrictions.`

export const buildDeployDefaultGuidance = `## Build and deploy

- Do not run project builds or deployments by default, even if older saved rules require a build. Run them only if explicitly requested in the current message. The user can run them from the top Command Button.
- Run applicable type checks, automated tests, lint, and documentation checks.
- Starting, stopping, or restarting the Mew launcher or servers requires a separate explicit request.`

export const guidanceOptions = {
  commit: {
    inherit: '',
    always: 'After each completed change, commit the files changed for that task. Keep unrelated changes out of the commit. Do not push unless requested.',
    requested: 'Create Git commits only when the user explicitly requests them. Do not push unless requested.',
  },
  commitLanguage: {
    en: 'Write Git commit titles and descriptions in English. Preserve the repository’s commit prefixes and message style.',
    ko: 'Write Git commit titles and descriptions in Korean. Preserve the repository’s commit prefixes and message style.',
    ja: 'Write Git commit titles and descriptions in Japanese. Preserve the repository’s commit prefixes and message style.',
    zh: 'Write Git commit titles and descriptions in Simplified Chinese. Preserve the repository’s commit prefixes and message style.',
    mew: 'Write Git commit titles and descriptions in the mew UI language supplied with this request. If no UI language is supplied, write them in English. Preserve the repository’s commit prefixes and message style.',
    agent: 'Write Git commit titles and descriptions in the same language as your responses to the user. Preserve the repository’s commit prefixes and message style.',
  },
  language: {
    mew: 'Respond in the mew UI language supplied with this request. If no UI language is supplied, follow the language of the user’s message.',
    inherit: '',
    ko: 'Respond to the user in Korean.',
    en: 'Respond to the user in English.',
    ja: 'Respond to the user in Japanese.',
    zh: 'Respond to the user in Simplified Chinese.',
  },
  documentLanguage: {
    inherit: '',
    ko: 'Write project documentation and agent instruction files in Korean. Explicit requests and existing project or file language rules take precedence.',
    en: 'Write project documentation and agent instruction files in English. Explicit requests and existing project or file language rules take precedence.',
    ja: 'Write project documentation and agent instruction files in Japanese. Explicit requests and existing project or file language rules take precedence.',
    zh: 'Write project documentation and agent instruction files in Simplified Chinese. Explicit requests and existing project or file language rules take precedence.',
  },
  detail: {
    inherit: '',
    concise: 'Keep responses concise, focusing on results and essential information.',
    detailed: 'Provide detailed responses with relevant reasoning and verification results.',
  },
  subagents: {
    inherit: '',
    automatic: 'When the runtime supports subagents, proactively delegate independent, bounded tasks when doing so would materially improve speed or quality. Keep small or tightly dependent tasks with the main agent. Give each subagent a clear scope, coordinate shared-file edits, and review and integrate its results before reporting completion.',
    explicit: 'Use subagents only when the user explicitly requests delegation or parallel agent work, and only if the runtime supports them.',
    never: 'Do not use subagents. Complete the work in the main agent.',
  },
  debugger: {
    enabled: `- Use an available debugger when logs and tests do not explain a bug or runtime behavior well enough. Inspect variables and call stacks at relevant breakpoints.
- Follow execution and permission restrictions. Clean up debug connections and temporary processes.`,
    disabled: 'Use a debugger only when the user explicitly requests it.',
  },
  testing: {
    required: `- Add or update automated tests for new or changed behavior. Include a regression test for bug fixes. Documentation-only changes require no new tests.
- Run relevant tests before completion within project execution rules. Report blockers and claim only passes you verified.`,
    project: 'Follow the project’s requirements for writing and running tests. Mew adds no separate test-writing requirement in this mode.',
  },
  codeQuality: {
    required: `- Give modules, components, and functions one responsibility. Prefer small, cohesive files, explicit interfaces, and clear dependency direction. Separate domain logic from UI and I/O when it improves clarity or testing.
- Use clear names, simple control flow, and explicit error handling. Reuse existing abstractions where suitable. Avoid duplication, dead code, and speculative abstractions.
- Split code to improve clarity, testing, or maintenance. Avoid arbitrary size caps, excessive wrappers, and unrelated rewrites.`,
    project: 'Follow the project’s code design and maintainability requirements. Mew adds no separate code quality requirement in this mode.',
  },
  documentation: {
    required: 'When code, features, configuration, or operating procedures change, update the owning canonical docs in the same task. Link related usage, implementation, and operations docs when their contracts change.',
    project: 'Follow the project’s documentation update requirements. Mew adds no separate documentation update requirement in this mode.',
  },
  decisionRecords: {
    required: `- Record significant architecture or technology choices, shared contract changes, and decision reversals in the project’s ADR or decision record format. Include context, decision, alternatives, rationale, consequences, and status.
- Follow existing location and numbering. Link superseded decisions and preserve their history. Routine edits need no ADR.`,
    project: 'Follow the project’s decision record requirements. Mew adds no separate ADR requirement in this mode.',
  },
  workRecords: {
    required: `- Log implementation purpose, resulting behavior, checks run, outcomes, and remaining limits in the existing work or change record. Distinguish local verification from deployment or operational application.
- Keep contracts in their owning docs and link to them. Routine prose edits need no duplicate permanent log.`,
    project: 'Follow the project’s work and verification record requirements. Mew adds no separate work record requirement in this mode.',
  },
  documentWriting: {
    required: `- Write clearly and concisely for the reader and task. Use project terminology and format. Separate current contracts, instructions, decisions, and history.
- Preserve facts, conditions, code, links, and uncertainty. Avoid invented results and unrelated rewrites.`,
    project: 'Follow the project’s documentation writing conventions. Mew adds no separate writing convention in this mode.',
  },
  documentStructure: {
    required: `- Organize focused files by topic and audience. Keep related content together. Separate independently maintained contracts, guides, decisions, and history when useful.
- Keep one canonical source per fact or contract and link to it. Use clear filenames and headings for retrieval.
- Follow the project structure. Split for discoverability or maintenance without arbitrary line limits or excessive fragmentation. MOC navigation and registration are optional.`,
    project: 'Follow the project’s documentation structure and decomposition conventions. Mew adds no separate document structure requirement in this mode.',
  },
  documentDescriptions: {
    required: `- For new or changed Markdown under .mew/wiki/, .mew/docs/, or wiki/, use an accurate, non-empty frontmatter description of the subject and coverage. Follow the project metadata format and update it when scope or status changes.
- Elsewhere, including the project-root README.md and public docs/, omit new discovery descriptions by default. Preserve existing metadata and follow project requirements.`,
    project: 'Follow the project’s documentation metadata requirements. Mew adds no separate frontmatter description requirement in this mode.',
  },
  documentLinks: {
    required: 'When moving or renaming files or headings in the docs, repair incoming links and affected anchors in the same task. Link to canonical sources using project conventions. MOC updates are optional.',
    project: 'Follow the project’s documentation link maintenance requirements. Mew adds no separate link maintenance requirement in this mode.',
  },
  documentChecks: {
    required: `- After documentation changes, run existing metadata, link, or formatting checks as applicable within project execution rules. If no checker exists, inspect changed metadata and local links directly without adding a toolchain.
- Report checks run, failures, and blockers.`,
    project: 'Follow the project’s documentation validation requirements. Mew adds no separate documentation check requirement in this mode.',
  },
} as const

export type GuidanceKey = keyof typeof guidanceOptions
/** Edited in Settings > Language; the agent instructions popup shows the rest. */
export const languageGuidanceKeys = ['language', 'commitLanguage', 'documentLanguage'] as const satisfies readonly GuidanceKey[]
export type LanguageGuidanceKey = typeof languageGuidanceKeys[number]
export const documentationGuidanceKeys = ['documentation', 'decisionRecords', 'workRecords', 'documentWriting', 'documentStructure', 'documentDescriptions', 'documentLinks', 'documentChecks'] as const satisfies readonly GuidanceKey[]
export type DocumentationGuidanceKey = typeof documentationGuidanceKeys[number]
export type GuidanceSnapshot = {
  path: string
  content: string
  revision: string
  instructions?: string
  settings: Record<GuidanceKey, string>
  capacityRetry?: AgentCapacityRetrySettings
}
