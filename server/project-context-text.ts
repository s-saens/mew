import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { readAgentGuidance } from './agent-guidance.ts'
import { withDocumentationSkillGuidance } from './documentation-skills.ts'
import { commitSkillGuidance } from './mew-skills.ts'
import { listSkills, type SkillSummary } from './skills.ts'
import { agentExecutionOptionsText, type AgentExecutionOptions } from '../shared/agent-execution-options.ts'
import type { AgentContextBinding, ProjectAgentSettings } from '../shared/project-agent-context.ts'

export const CONTEXT_START = '<mew-context version="1">'
export const CONTEXT_END = '</mew-context>'

export function describeAgentContext(binding: AgentContextBinding, settings: ProjectAgentSettings, cwd: string, locale?: string, disableMewInstructions = false, execution?: AgentExecutionOptions): string {
  if (!settings.enabled || disableMewInstructions) return ''
  // A create-project preview has no folder from which to resolve project skills yet.
  const skills = fs.existsSync(cwd) ? listSkills(cwd) : []
  return fullProjectContext(projectContextParts(binding, settings, cwd, skills, locale), execution)
}

export type ProjectContextParts = ReturnType<typeof projectContextParts>

export function fullProjectContext(parts: ProjectContextParts, execution?: AgentExecutionOptions): string {
  const recorder = `Change intent recorder: run ${parts.recorderCommand} with JSON on stdin: {"purpose":"brief reason for this task's changes","files":["repository-root-relative changed paths"],"verification":"checks actually performed (optional)"}. This writes disposable Git metadata only; it does not stage, commit or authorize a commit.`
  const project = parts.project ? `Additional project guidance:\nThese instructions apply only to this project and take precedence over conflicting Mew-wide preferences. Explicit user requests and applicable project instructions still apply.\n${parts.project}` : ''
  const requestExecution = execution ? agentExecutionOptionsText(execution) : ''
  return [parts.guidance + parts.documentation, requestExecution, parts.commit, recorder, parts.paths, project].filter(Boolean).join('\n\n')
}

export function projectContextParts(binding: AgentContextBinding, settings: ProjectAgentSettings, cwd: string, skills: SkillSummary[], locale?: string) {
  const guidance = readAgentGuidance(locale)
  const commit = skills.find(skill => skill.name === 'commit')
  const isFile = (p: string) => { try { return fs.statSync(p).isFile() } catch { return false } }
  const docEntry = (dir: string) => {
    const agent = path.join(dir, 'AGENT.md')
    return isFile(agent) ? [agent] : [path.join(dir, 'README.md')]
  }
  const agentCandidates = [
    path.join(binding.projectRoot, 'AGENTS.md'),
    ...docEntry(binding.docsRoot),
    ...settings.entrypoints.map(p => path.join(binding.projectRoot, p)),
  ]
  if (cwd !== binding.projectRoot) agentCandidates.push(path.join(cwd, 'AGENTS.md'), ...docEntry(path.join(cwd, 'docs')))
  const existing = (list: string[]) => [...new Set(list)].filter(isFile)
  const agentEntries = existing(agentCandidates)
  const fallbackCandidates = [path.join(binding.projectRoot, 'README.md'), ...(cwd !== binding.projectRoot ? [path.join(cwd, 'README.md')] : [])]
  const entries = agentEntries.length ? agentEntries : existing(fallbackCandidates)
  const paths = [
    `Project root: ${JSON.stringify(binding.projectRoot)}`,
    `Working directory: ${JSON.stringify(cwd)}`,
    `Documents folder: ${JSON.stringify(binding.docsRoot)}`,
    `Documentation boot paths (read if present):\n${['AGENT.md', 'README.md'].map(p => `- ${JSON.stringify(path.join(binding.docsRoot, p))}`).join('\n')}`,
    entries.length ? `Existing entrypoints (paths, not document contents):\n${entries.map(p => `- ${JSON.stringify(p)}`).join('\n')}` : 'No entrypoint documents found yet. Use the existing project structure; Documents setup is available from its settings in mew.',
    settings.entrypoints.length ? `Configured entrypoints (report missing files):\n${settings.entrypoints.map(p => `- ${JSON.stringify(path.join(binding.projectRoot, p))}`).join('\n')}` : '',
  ].filter(Boolean).join('\n\n')
  return {
    guidance,
    documentation: withDocumentationSkillGuidance(guidance, skills).slice(guidance.length),
    commit: commit ? commitSkillGuidance(commit.path) : '',
    recorderCommand: `${shellQuote(process.execPath)} ${shellQuote(fileURLToPath(new URL('./git-change-intent-cli.ts', import.meta.url)))} --cwd ${shellQuote(binding.projectRoot)}`,
    paths,
    readingList: [
      [
        `Root: ${compactPath(binding.projectRoot)}`,
        cwd !== binding.projectRoot && `Cwd: ${compactPath(cwd)}`,
        `Docs: ${compactPath(binding.docsRoot)}`,
      ].filter(Boolean).join(' | '),
      entries.length ? `Entries: ${entries.map(p => compactPath(path.relative(binding.projectRoot, p))).join(', ')}` : 'No entries; keep structure (Documents setup in Mew settings).',
      ...settings.entrypoints.filter(p => !entries.includes(path.join(binding.projectRoot, p))).map(p => `Report missing entrypoint: ${JSON.stringify(p)}`),
    ].filter(Boolean).join('\n'),
    project: settings.instructions,
  }
}

export function contextBlock(text: string): string {
  return `${CONTEXT_START}\n${text}\n${CONTEXT_END}`
}

/** Adapters may concatenate ACP text blocks when replaying history. */
export function stripMewContext(text: string): string {
  if (!text.includes(CONTEXT_START)) return text
  return text.replace(/\s*<mew-context version="1">[\s\S]*?<\/mew-context>/g, '').trimEnd()
}

function compactPath(value: string): string { return /[\s,|"]/.test(value) ? JSON.stringify(value) : value }
function shellQuote(value: string): string { return "'" + value.replaceAll("'", "'\\''") + "'" }
