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

const wait = 'Needed background results → wait or status tool now. Never rerun or rely on notifications. Detached services exempt.'
const titleRule = 'Once per reply, right before the final answer, call mew-edit set_session_title with a short title for the whole conversation in the user language. Never mention or retry it.'

function projectRules(parts: ProjectContextParts) {
  const inline: string[] = [], start: string[] = [], finish: string[] = []
  const code: string[] = [], changes: string[] = [], docs: string[] = []
  const destinations: Record<GuidanceKey, string[]> = {
    language: inline, detail: inline, subagents: inline, commit: inline, commitLanguage: finish,
    testing: code, codeQuality: code, debugger: code,
    documentation: changes, decisionRecords: changes, workRecords: changes,
    documentWriting: docs, documentStructure: docs, documentDescriptions: docs, documentLinks: docs, documentChecks: docs,
  }
  for (const { key, text } of guidanceSections(parts.guidance)) {
    if (!text.trim()) continue
    if (!key || !(key in guidanceOptions)) {
      if (key) start.push(text)
      else routeDefaultProse(text.trim(), start, changes, finish)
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
  if (parts.project) start.push('Project rules override Mew defaults', parts.project)
  if (parts.documentation) {
    const locale = documentationLocale(parts.guidance)
    const language = locale ? documentationSkills[locale].language : 'response language, else user language'
    docs.push(`- Default source: ${language}. Honor explicit/project languages, preserve file languages. Read matching technical-docs skill before planning/editing. Resolve references from real skill path. Requested translations only, final source → each target directly with target skill. No unrelated rewrites.`)
  }
  if (parts.commit) finish.push('- Authorized by user or preference → read listed commit skill, split logically. No runtime copies.')
  finish.push(`Change intent recorder: ${parts.recorderCommand}\nstdin JSON {"purpose":"brief reason","files":["repo-relative paths"],"verification":"optional checks run"} — disposable metadata only, no staging or commit authority.`)
  return { inline, start, code, changes, docs, finish }
}

/** One private file per active turn. Retries reuse it even if the settings change. */
export function promptGuidance(parts: ProjectContextParts | null, policy: RuntimeSkillPolicy, sessionTitle = false, execution?: AgentExecutionOptions) {
  const lines: string[] = [], index: string[] = [], inline: string[] = []
  function section(label: string, texts: string[]) {
    const body = texts.filter(Boolean).join('\n').trim()
    if (!body) return
    const first = lines.length + 1
    for (const line of body.split(/\r\n?|\n/)) lines.push(line)
    index.push(`${label} ${first}-${lines.length}`)
  }
  if (parts) {
    const rules = projectRules(parts)
    inline.push(...rules.inline)
    section('Before any work', rules.start)
    section('Before edits', rules.changes)
    section('Code/tests/debug', rules.code)
    section('Docs', rules.docs)
    section('Before commit/edit completion', rules.finish)
  }
  section('Skills', [compactSkillCatalog(policy)])
  const body = lines.join('\n') + '\n'
  const version = createHash('sha256').update(JSON.stringify(inline)).update(body).digest('hex').slice(0, 16)
  const directory = path.resolve(DATA_DIR, 'prompt-guidance')
  const file = path.join(directory, randomBytes(12).toString('base64url') + '.txt')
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
    'You are working through mew. User/project rules prevail.',
    `Read applicable lines from ${JSON.stringify(file)} unless retained at revision ${version}. Follow them. Report access failures.`,
    index.join(', '),
    parts && 'Preserve work. Push/build/deploy and launcher/server lifecycle each require explicit requests.',
    execution && agentExecutionOptionsLine(execution),
    ...inline,
    `Auto-select only below. Read entry and skill file first.\n${policy.enabled.map(skill => skill.name).join(' ') || '(none)'}`,
    wait,
    sessionTitle && titleRule,
  ].filter(Boolean).join('\n'))
  return { text, dispose }
}
