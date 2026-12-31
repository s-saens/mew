import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import { guidanceOptions, type GuidanceKey } from '../shared/agent-guidance.ts'
import { agentExecutionOptionsLine, type AgentExecutionOptions } from '../shared/agent-execution-options.ts'
import { guidanceSections } from './agent-guidance.ts'
import { DATA_DIR } from './dataDir.ts'
import { contextBlock, fullProjectContext, type ProjectContextParts } from './project-context-text.ts'
import { compactPresets, routeDefaultProse } from './compact-agent-rules.ts'
import { documentationLocale, documentationSkills } from './documentation-skills.ts'
import { compactSkillCatalog, skillLibraryPrompt, type RuntimeSkillPolicy } from './skill-runtime-policy.ts'

const wait = 'Bg results needed: wait or status tool now; never rerun/rely on notifications (detached exempt).'
const titleRule = 'Once per reply before final answer: mew-edit set_session_title (short user-lang title); never mention/retry.'

function projectRules(parts: ProjectContextParts, isolated: boolean) {
  const inline: string[] = [], start: string[] = [], finish: string[] = []
  const code: string[] = [], changes: string[] = [], docs: string[] = []
  const destinations: Record<GuidanceKey, string[]> = {
    language: inline, detail: inline, subagents: inline, commit: inline, commitLanguage: finish,
    testing: code, codeQuality: code, debugger: code,
    documentation: changes, decisionRecords: changes, workRecords: changes,
    documentLanguage: docs, documentWriting: docs, documentStructure: docs, documentDescriptions: docs, documentLinks: docs, documentChecks: docs,
  }
  for (const { key, text } of guidanceSections(parts.guidance)) {
    if (!text.trim()) continue
    if (!key || !(key in guidanceOptions)) {
      if (key) start.push(text)
      else routeDefaultProse(text.trim(), start, changes, finish, isolated)
      continue
    }
    const setting = key as GuidanceKey
    const target = destinations[setting]
    if (Object.values(guidanceOptions[setting]).some(value => value === text)) {
      target.push(compactPresets.get(text) ?? text)
    } else if (target === inline) inline.push(text)
    else start.push(text)
  }
  start.push(parts.readingList)
  if (parts.project) start.push(`Project (> Mew): ${parts.project}`)
  if (parts.documentation) {
    const locale = documentationLocale(parts.guidance)
    const language = locale ? documentationSkills[locale].language : 'response language, else user language'
    docs.push(`Doc lang: default source ${language} (explicit/project/file langs prevail). Read matching technical-docs skill first (resolve refs from real skill path). Requested translations only: final source -> each target via target skill; no unrelated rewrites.`)
  }
  if (parts.commit) finish.push('Authorized commit (user/pref): read commit skill, split logically; no runtime copies.')
  finish.push(`Change intent recorder: ${parts.recorderCommand}\nstdin {"purpose":"...","files":["rel paths"],"verification":"opt"} (advisory; no stage/commit authority)`)
  return { inline, start, code, changes, docs, finish }
}

/** One private file per active turn. Retries reuse it even if the settings change. */
export function promptGuidance(parts: ProjectContextParts | null, policy: RuntimeSkillPolicy, sessionTitle = false, execution?: AgentExecutionOptions, isolated = false) {
  const lines: string[] = [], index: string[] = [], inline: string[] = []
  function section(label: string, texts: string[]) {
    const body = texts.filter(Boolean).join('\n').trim()
    if (!body) return
    const first = lines.length + 1
    for (const line of body.split(/\r\n?|\n/)) lines.push(line)
    index.push(`${label} ${first}-${lines.length}`)
  }
  if (parts) {
    const rules = projectRules(parts, isolated)
    inline.push(...rules.inline)
    section('Start', rules.start)
    section('Edits', rules.changes)
    section('Code', rules.code)
    section('Docs', rules.docs)
    section('Finish', rules.finish)
  }
  section('Skills', [compactSkillCatalog(policy)])
  const body = lines.join('\n') + '\n'
  const version = createHash('sha256').update(JSON.stringify(inline)).update(body).digest('hex').slice(0, 8)
  const directory = path.resolve(DATA_DIR, 'prompt-guidance')
  const file = path.join(directory, randomBytes(6).toString('base64url') + '.txt')
  const dispose = () => {
    try { fs.rmSync(file, { force: true }) }
    catch (error) { console.warn('Could not remove temporary agent guidance', error) }
  }
  try {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 })
    fs.writeFileSync(file, body, { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') dispose()
    return { text: contextBlock([parts && fullProjectContext(parts, execution), !parts && execution && agentExecutionOptionsLine(execution), skillLibraryPrompt('', policy), wait, sessionTitle && titleRule].filter(Boolean).join('\n\n')), dispose: () => {} }
  }

  const text = contextBlock([
    parts
      ? (execution ? 'Mew: user/project rules prevail. Preserve work; push needs explicit request.' : 'Mew: user/project rules prevail. Preserve work; push/build/deploy & launcher/server lifecycle need explicit requests.')
      : 'Mew: user/project rules prevail.',
    `Read lines from ${JSON.stringify(file)} unless revision ${version} retained; report errors.`,
    index.join(', '),
    execution && agentExecutionOptionsLine(execution),
    ...inline,
    `Auto-select only below (read entry/skill first): ${policy.enabled.map(skill => skill.name).join(' ') || '(none)'}`,
    wait,
    sessionTitle && titleRule,
  ].filter(Boolean).join('\n'))
  return { text, dispose }
}
