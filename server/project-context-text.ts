import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { readAgentGuidance } from './agent-guidance.ts'
import { withDocumentationSkillGuidance } from './documentation-skills.ts'
import { commitSkillGuidance } from './mew-skills.ts'
import { listSkills } from './skills.ts'
import type { AgentContextBinding, ProjectAgentSettings } from '../shared/project-agent-context.ts'
import { agentExecutionOptionsText, type AgentExecutionOptions } from '../shared/agent-execution-options.ts'

export const CONTEXT_START = '<mew-context version="1">'
export const CONTEXT_END = '</mew-context>'

function defaultInstructions(binding: AgentContextBinding, cwd: string, locale?: string, execution?: AgentExecutionOptions): string[] {
  const skills = listSkills(cwd)
  const commit = skills.find(skill => skill.name === 'commit')
  return [
    withDocumentationSkillGuidance(readAgentGuidance(locale, execution), skills),
    commit ? commitSkillGuidance(commit.path) : '',
    `Change intent recorder: run ${shellQuote(process.execPath)} ${shellQuote(fileURLToPath(new URL('./git-change-intent-cli.ts', import.meta.url)))} --cwd ${shellQuote(binding.projectRoot)} with JSON on stdin: {"purpose":"brief reason for this task's changes","files":["repository-root-relative changed paths"],"verification":"checks actually performed (optional)"}. This writes disposable Git metadata only; it does not stage, commit or authorize a commit.`,
  ]
}

export function describeAgentContext(binding: AgentContextBinding, settings: ProjectAgentSettings, cwd: string, locale?: string, execution?: AgentExecutionOptions, disableMewInstructions = false): string {
  if (!settings.enabled) return execution ? agentExecutionOptionsText(execution) : ''
  const candidates = [path.join(binding.projectRoot, 'AGENTS.md'), path.join(binding.projectRoot, 'README.md'),
    ...['AGENT.md', 'README.md'].map(p => path.join(binding.docsRoot, p)),
    ...settings.entrypoints.map(p => path.join(binding.projectRoot, p))]
  if (cwd !== binding.projectRoot) candidates.push(path.join(cwd, 'AGENTS.md'), path.join(cwd, 'README.md'), path.join(cwd, 'docs/AGENT.md'), path.join(cwd, 'docs/README.md'))
  const entries = [...new Set(candidates)].filter(p => { try { return fs.statSync(p).isFile() } catch { return false } })
  return [
    ...(disableMewInstructions ? [] : defaultInstructions(binding, cwd, locale, execution)),
    `Project root: ${JSON.stringify(binding.projectRoot)}`,
    `Working directory: ${JSON.stringify(cwd)}`,
    `Documents folder: ${JSON.stringify(binding.docsRoot)}`,
    `Documentation boot paths (read if present):\n${['AGENT.md', 'README.md'].map(p => `- ${JSON.stringify(path.join(binding.docsRoot, p))}`).join('\n')}`,
    entries.length ? `Existing entrypoints (paths, not document contents):\n${entries.map(p => `- ${JSON.stringify(p)}`).join('\n')}` : 'No entrypoint documents found yet. Use the existing project structure; Documents setup is available from its settings in mew.',
    settings.entrypoints.length ? `Configured entrypoints (report missing files):\n${settings.entrypoints.map(p => `- ${JSON.stringify(path.join(binding.projectRoot, p))}`).join('\n')}` : '',
    settings.instructions ? `Additional project guidance:\nThese instructions apply only to this project and take precedence over conflicting Mew-wide preferences. Explicit user requests and applicable project instructions still apply.\n${settings.instructions}` : '',
    execution ? agentExecutionOptionsText(execution) : '',
  ].filter(Boolean).join('\n\n')
}

export function contextBlock(text: string): string {
  return `${CONTEXT_START}\n${text}\n${CONTEXT_END}`
}

/** Adapters may concatenate ACP text blocks when replaying history. */
export function stripMewContext(text: string): string {
  if (!text.includes(CONTEXT_START)) return text
  return text.replace(/\s*<mew-context version="1">[\s\S]*?<\/mew-context>/g, '').trimEnd()
}

function shellQuote(value: string): string { return "'" + value.replaceAll("'", "'\\''") + "'" }
