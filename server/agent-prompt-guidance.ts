import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import { guidanceOptions, type GuidanceKey } from '../shared/agent-guidance.ts'
import { guidanceSections } from './agent-guidance.ts'
import { DATA_DIR } from './dataDir.ts'
import { contextBlock, fullProjectContext, type ProjectContextParts } from './project-context-text.ts'
import { skillLibraryPrompt, type RuntimeSkillPolicy } from './skill-runtime-policy.ts'

const wait = 'Collect needed background results this turn via wait or status tool. Never rerun or rely on notifications. Exclude detached services.'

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
      start.push(text.trim())
      continue
    }
    const setting = key as GuidanceKey
    const target = destinations[setting]
    if (key === 'commit' && text === guidanceOptions.commit.always) inline.push('Commit only task files after each completed change.')
    else if (key === 'commit' && text === guidanceOptions.commit.requested) inline.push('Commit only on request.')
    else if (target === inline || Object.values(guidanceOptions[setting]).some(value => value === text)) target.push(text)
    else start.push(text)
  }
  start.push(parts.readingList, parts.project)
  docs.push(parts.documentation)
  finish.push(parts.commit, parts.recorder)
  return { inline, start, code, changes, docs, finish }
}

/** One private file per active turn. Retries reuse it even if the settings change. */
export function promptGuidance(parts: ProjectContextParts | null, policy: RuntimeSkillPolicy) {
  const catalog = skillLibraryPrompt('', policy)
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
    section('Code/tests/debug', rules.code)
    section('Changes/ADRs/logs', rules.changes)
    section('Docs', rules.docs)
    section('Before commit or finishing edits', rules.finish)
  }
  section('Skills', [catalog])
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
    return { text: contextBlock([parts && fullProjectContext(parts), catalog, wait].filter(Boolean).join('\n\n')), dispose: () => {} }
  }

  const text = contextBlock([
    'You are working through mew. User and project instructions prevail.',
    `Read and follow required lines from ${JSON.stringify(file)} unless already read at revision ${version}. Report inaccessible rules.`,
    index.join(', '),
    parts && 'Read README and entrypoints. Check Git first. Preserve work. Use existing main or stop and report. Push/build/deploy/launcher/server actions each need explicit requests. Run applicable checks. List used skills only on the final line.',
    ...inline,
    `Only auto-select these skills this turn. Check descriptions if unsure. Read matching entries and skill files first. Workflow-only dependencies. Honor explicit requests.\n${policy.enabled.map(skill => skill.name).join(' ') || '(none)'}`,
    wait,
  ].filter(Boolean).join('\n'))
  return { text, dispose }
}
