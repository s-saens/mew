import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { AsyncLocalStorage } from 'node:async_hooks'
import { agentSettingsPath } from './agent-account-settings.ts'
import { DATA_DIR, writeFileAtomic } from './dataDir.ts'
import { buildDeployDefaultGuidance, gitWorkingGuidance, guidanceOptions, type GuidanceKey, type GuidanceSnapshot } from '../shared/agent-guidance.ts'
import { agentCapacityRetryMetadata, agentCapacityRetryValidationError, defaultAgentCapacityRetrySettings, type AgentCapacityRetrySettings } from '../shared/agent-capacity-retry.ts'

export const AGENT_GUIDANCE_PATH = path.join(DATA_DIR, 'agent-guidance.md')
export const agentGuidancePath = () => agentSettingsPath('agent-guidance.md')
const legacyPath = () => agentSettingsPath('agent-guidance.txt')
const template = new URL('./prompts/agent-guidance.txt', import.meta.url)
export const skillUsageGuidance = 'Do not announce skill use in opening or progress messages unless higher-priority instructions require it. End the final response with one line naming only the skills used, without duplicates. Use "사용된 스킬: <names>" in Korean, "Used skills: <names>" in English, or the equivalent in the response language. Omit this line when no skills were used.'
const formerSkillUsageGuidance = 'Do not announce skill use in opening or progress messages. If you used skills, end the final response with a single line listing only the skills actually used, without duplicates: "사용된 스킬: <names>" for Korean responses, "Used skills: <names>" for English responses, or an equivalent label in the response language. Omit this line when no skills were used. Follow higher-priority instructions when they require a skill announcement.'
export type CommitLanguageSnapshot = { commitLanguage: string; responseLanguage: string | null }
const commitLanguageContext = new AsyncLocalStorage<CommitLanguageSnapshot>()

function seed(): Buffer {
  try { return fs.readFileSync(legacyPath()) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    return fs.readFileSync(template)
  }
}

/** Publish a complete seed atomically; concurrent hosts never replace an existing file. */
export function ensureAgentGuidance(): string {
  try { fs.lstatSync(agentGuidancePath()); return agentGuidancePath() }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
  fs.mkdirSync(path.dirname(agentGuidancePath()), { recursive: true, mode: 0o700 })
  const temporaryDir = fs.mkdtempSync(path.join(DATA_DIR, '.agent-guidance-'))
  const temporary = path.join(temporaryDir, 'seed')
  try {
    fs.writeFileSync(temporary, seed(), { mode: 0o600 })
    try { fs.linkSync(temporary, agentGuidancePath()) }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error }
  } finally { fs.rmSync(temporaryDir, { recursive: true, force: true }) }
  return agentGuidancePath()
}

/** No cache: edits apply to the next request. Preview alone does not create state. */
export function readAgentGuidance(locale?: string): string {
  try { return effectiveGuidance(fs.readFileSync(agentGuidancePath(), 'utf8').trim(), locale) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    return effectiveGuidance(seed().toString('utf8').trim(), locale)
  }
}

/** Runtime policy is account-scoped and reread for each new request. */
export function readAgentCapacityRetrySettings(): AgentCapacityRetrySettings {
  try { return capacityRetrySettings(fs.readFileSync(agentGuidancePath(), 'utf8')) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    return capacityRetrySettings(seed().toString('utf8'))
  }
}

function effectiveGuidance(content: string, locale?: string): string {
  content = withoutRetiredBranchGuidance(content)
  content = withoutRetiredBuildVerificationGuidance(content)
  // Retry timing belongs to the supervisor, not the agent's instruction text.
  try {
    const retry = isolatedRegion(content, 'capacityRetry')
    if (retry) content = content.slice(0, retry.from) + content.slice(retry.to)
  } catch { /* Preserve handwritten text surrounding damaged markers. */ }
  const defaults = withSettingDefaults(withoutFormerFreeformDefaults(content))
  content = `${defaults}\n\n${gitWorkingGuidance}\n\n${buildDeployDefaultGuidance}`
  return withCommitLanguageSnapshot(resolveCommitLanguage(resolveGuidanceLanguage(withSkillUsageDefault(content), locale), locale))
}

/** The AI commit planner uses the same account preference as ordinary agents. */
export function readCommitLanguageGuidance(locale?: string): string {
  const content = readAgentGuidance(locale)
  try {
    const block = isolatedRegion(content, 'commitLanguage')
    if (!block) return ''
    if (block.text !== guidanceOptions.commitLanguage.agent) return block.text
    const response = isolatedRegion(content, 'language')
    const instructions = isolatedRegion(content, 'instructions')
    const context = [response?.text, instructions?.text, handwrittenGuidance(content)].filter(Boolean).join('\n\n')
    return `${block.text}\nResponse-language guidance captured when this job started:\n${context || '(No explicit response-language guidance.)'}\nIf this guidance does not establish a response language, use English for this automatic planning request, which has no user-language sample.`
  }
  catch { return '' }
}

export function captureCommitLanguageSnapshot(locale?: string): CommitLanguageSnapshot | undefined {
  const content = readAgentGuidance(locale)
  try {
    const commit = isolatedRegion(content, 'commitLanguage')
    const response = isolatedRegion(content, 'language')
    if (!commit?.text || (!response && markers('language').some(marker => content.includes(marker)))) return undefined
    return { commitLanguage: commit.text, responseLanguage: response?.text ?? null }
  } catch { return undefined }
}

/** Scope only the two language preferences; all other current guidance stays intact. */
export function runWithCommitLanguageSnapshot<T>(snapshot: CommitLanguageSnapshot | undefined, action: () => T): T {
  if (!snapshot || typeof snapshot.commitLanguage !== 'string' || !snapshot.commitLanguage.trim()
    || (snapshot.responseLanguage !== null && typeof snapshot.responseLanguage !== 'string')
    || [snapshot.commitLanguage, snapshot.responseLanguage].some(text => text && /<!--\s*\/?mew:agent-setting:/.test(text))) return action()
  return commitLanguageContext.run(snapshot, action)
}

function withCommitLanguageSnapshot(content: string): string {
  const snapshot = commitLanguageContext.getStore()
  if (!snapshot) return content
  for (const [key, text] of [['commitLanguage', snapshot.commitLanguage], ['language', snapshot.responseLanguage]] as const) {
    try {
      const block = isolatedRegion(content, key), [start, end] = markers(key)
      if (!block && (content.includes(start) || content.includes(end))) continue
      const replacement = text === null ? '' : `${start}\n${text}\n${end}`
      if (block) content = content.slice(0, block.from) + replacement + content.slice(block.to)
      else if (replacement) content += `${content ? '\n\n' : ''}${replacement}`
    } catch { /* Keep damaged live blocks available for manual repair. */ }
  }
  return content
}

function handwrittenGuidance(content: string): string {
  const regions = regionKeys.map(key => region(content, key)).filter(block => block !== null).sort((a, b) => a.from - b.from)
  if (regions.some((block, i) => i > 0 && block.from < regions[i - 1].to)) return ''
  for (const block of regions.reverse()) content = content.slice(0, block.from) + content.slice(block.to)
  return content.trim()
}

function withSkillUsageDefault(content: string): string {
  return content.includes(skillUsageGuidance) || content.includes(formerSkillUsageGuidance) ? content : `${content}${content ? '\n\n' : ''}${skillUsageGuidance}`
}

function resolveGuidanceLanguage(content: string, locale?: string): string {
  const key = locale === 'zh-CN' ? 'zh' : locale
  if (!key || !['ko', 'en', 'ja', 'zh'].includes(key)) return content
  try {
    const block = isolatedRegion(content, 'language')
    if (block?.text !== guidanceOptions.language.mew) return content
    const text = guidanceOptions.language[key as 'ko' | 'en' | 'ja' | 'zh']
    return content.slice(0, block.from) + content.slice(block.from, block.to).replace(block.text, text) + content.slice(block.to)
  } catch { return content }
}

function resolveCommitLanguage(content: string, locale?: string): string {
  try {
    const block = isolatedRegion(content, 'commitLanguage')
    if (!block) return content
    let key: string | undefined
    if (block.text === guidanceOptions.commitLanguage.mew) key = locale === 'zh-CN' ? 'zh' : locale
    else if (block.text === guidanceOptions.commitLanguage.agent) {
      const response = isolatedRegion(content, 'language')
      key = Object.entries(guidanceOptions.language).find(([, text]) => text && text === response?.text)?.[0]
    }
    if (!key || !['ko', 'en', 'ja', 'zh'].includes(key)) return content
    const text = guidanceOptions.commitLanguage[key as 'ko' | 'en' | 'ja' | 'zh']
    return content.slice(0, block.from) + content.slice(block.from, block.to).replace(block.text, text) + content.slice(block.to)
  } catch { return content }
}

export class GuidanceError extends Error {
  status: number
  constructor(message: string, status = 400) { super(message); this.status = status }
}

const revisionOf = (content: string) => createHash('sha256').update(content).digest('hex')
type GuidanceRegionKey = GuidanceKey | 'branch' | 'instructions' | 'capacityRetry' | 'buildVerification'
const regionKeys: GuidanceRegionKey[] = [...Object.keys(guidanceOptions) as GuidanceKey[], 'branch', 'instructions', 'capacityRetry', 'buildVerification']
const markers = (key: GuidanceRegionKey) => [`<!-- mew:agent-setting:${key} -->`, `<!-- /mew:agent-setting:${key} -->`]

const formerSettingDefaults: Partial<Record<GuidanceKey, readonly string[]>> = {
  debugger: ['Use an available debugger when logs and tests do not adequately explain a bug or runtime behavior. Inspect variables and call stacks at relevant breakpoints. Follow existing execution and permission restrictions, and clean up debug connections and temporary processes afterward.'],
  testing: ['When adding or changing behavior or fixing a bug, you must write or update automated tests that verify the affected behavior. For bug fixes, include a regression test. Run the relevant tests before completing the task, following project execution restrictions. If tests cannot run, report the blocker and do not claim they passed. Documentation-only changes do not require new tests.'],
  codeQuality: ['Keep modules, components, and functions focused on a single responsibility. Prefer small, cohesive files, explicit interfaces, and clear dependency direction. Separate domain logic from UI and I/O where it improves understanding or testing. Use clear names, straightforward control flow, and explicit error handling; reuse existing abstractions and avoid duplication, dead code, and speculative abstractions. Split code when it improves understanding, testing, or maintenance, without arbitrary size limits or excessive tiny wrappers. Keep changes within the task and avoid unrelated rewrites.'],
  documentation: ['When code, features, configuration, or operating procedures change, update the owning canonical documentation in the same task. Update the existing source of truth instead of duplicating it, and link related usage, implementation, and operational documents when their contracts change.'],
  decisionRecords: ['Record significant architecture or technology choices, shared contract changes, and reversals of established decisions in an ADR or the project’s existing decision record format. Include context, the decision, alternatives, rationale, consequences, and status. Link superseded decisions and keep their history. Routine edits do not need an ADR; follow the project’s existing location and numbering.'],
  workRecords: ['For implementation work, record the purpose, resulting behavior, checks actually performed, outcomes, and remaining limitations in the project’s existing work or change record. Distinguish local verification from deployment or operational application. Keep current contracts in their owning documents and link to them; do not create duplicate permanent logs for routine prose edits.'],
  documentWriting: ['Write documentation for its intended reader and task, using clear, concise language and the project’s terminology and format. Separate current contracts, instructions, decisions, and historical work. Preserve facts, conditions, code, links, and uncertainty; do not invent verification results or rewrite unrelated documents.'],
  documentStructure: [
    'Organize documentation into small, focused files for a specific topic and intended reader. Separate independently maintained contracts, usage guides, decisions, and historical records when useful, while keeping closely related content together. Keep one canonical source for each fact or contract and link to it instead of duplicating it. Use clear filenames and accurate descriptions so agents can retrieve only the relevant documents. Preserve the project’s established documentation structure and description-first discovery; do not require MOC navigation or registration. Split documents when it improves retrieval or maintenance, without arbitrary line limits or excessive fragmentation.',
    'Organize documentation into small, focused files for a specific topic and intended reader. Separate independently maintained contracts, usage guides, decisions, and historical records when useful, while keeping closely related content together. Keep one canonical source for each fact or contract and link to it instead of duplicating it. Use clear filenames and headings so agents can retrieve relevant sections. Preserve the project’s established documentation structure. Mew does not require MOC navigation or registration. Split documents when it improves retrieval or maintenance, without arbitrary line limits or excessive fragmentation.',
  ],
  documentDescriptions: [
    'Give every new or changed documentation file an accurate, non-empty frontmatter description, and update it when the document’s scope or status changes. Describe the subject and coverage so agents can select relevant current documents without reading every body. Preserve the project’s established metadata format.',
    'Keep the project-root README.md free of description frontmatter by default. Give other new or changed documentation files an accurate, non-empty frontmatter description, and update it when the document’s scope or status changes. Describe the subject and coverage so agents can select relevant current documents without reading every body. Preserve the project’s established metadata format.',
    'Give new or changed project wiki Markdown files under .mew/wiki/, .mew/docs/, or wiki/ an accurate, non-empty frontmatter description. Describe the subject and coverage in the project’s metadata format. Update it when the scope or status changes. Omit new discovery descriptions elsewhere by default, including the project-root README.md and public docs/. Preserve existing metadata and follow applicable project requirements.',
  ],
  documentLinks: ['When documentation files or headings move or change names, update existing incoming links and relevant anchors in the same task. Link to canonical sources rather than copying facts. Follow the project’s link conventions; no MOC update is required by Mew.'],
  documentChecks: ['After documentation changes, run the project’s existing documentation checks for metadata, links, or formatting as applicable, following execution restrictions. If no checker exists, inspect changed metadata and local links directly without introducing a new toolchain. Report only checks actually performed and any failures or blockers.'],
}

const defaultPresets: Partial<{ [Key in GuidanceKey]: keyof typeof guidanceOptions[Key] }> = {
  documentation: 'required',
  decisionRecords: 'required',
  workRecords: 'required',
  documentWriting: 'required',
  documentStructure: 'required',
  documentDescriptions: 'required',
  documentLinks: 'required',
  documentChecks: 'required',
  commitLanguage: 'en',
  debugger: 'enabled',
  testing: 'required',
  codeQuality: 'required',
}

function withSettingDefaults(content: string): string {
  for (const [key, preset] of Object.entries(defaultPresets) as [GuidanceKey, string][]) {
    const [start, end] = markers(key)
    const currentText = (guidanceOptions[key] as Record<string, string>)[preset]
    if (!content.includes(start) && !content.includes(end)) {
      content += `${content ? '\n\n' : ''}${start}\n${currentText}\n${end}`
      continue
    }
    const formerTexts = formerSettingDefaults[key]
    if (!formerTexts) continue
    try {
      const block = region(content, key)
      if (block && formerTexts.includes(block.text) && isolatedRegion(content, key)) {
        const current = content.slice(block.from, block.to).replace(block.text, currentText)
        content = content.slice(0, block.from) + current + content.slice(block.to)
      }
    } catch { /* Preserve damaged settings blocks. */ }
  }
  return content
}

function withoutFormerFreeformDefaults(content: string): string {
  // Replace only complete former default paragraphs outside setting blocks.
  // The stored file, custom prose, examples, and explicit settings stay intact.
  const legacy = 'When code, features, or operating procedures change, update the owning canonical documentation in the same task. Give every new or changed document an accurate frontmatter description, and update existing links when paths move; no MOC update is required. Preserve historical sources; keep secrets and temporary debugging logs out of docs.'
  const formerDiscoveryGuidance = 'Before acting, follow applicable project instructions and read the project README. Use Documents entrypoints. For the project wiki, scan document paths and frontmatter description fields before reading relevant sections. For other documentation, use paths, headings, and text search. Select only relevant current documents without requiring MOC navigation or registration. If a referenced path is missing, report it instead of guessing another project.'
  const legacyMetadata = 'Give every new or changed document an accurate frontmatter description, and update existing links when paths move; no MOC update is required.'
  let regions: ReturnType<typeof region>[] | undefined
  try { regions = regionKeys.map(key => region(content, key)) } catch { /* Preserve damaged files for editor repair. */ }
  if (regions) {
    const protectedRegions = regions
    let offset = 0, fence: string | undefined
    content = content.split('\n').map(line => {
      const from = offset
      offset += line.length + 1
      const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
      if (marker) {
        if (!fence) fence = marker
        else if (marker[0] === fence[0] && marker.length >= fence.length) fence = undefined
        return line
      }
      if (fence || protectedRegions.some(block => block && block.from <= from && from < block.to)) return line
      const text = line.replace(/\r$/, '')
      if (text === formerSkillUsageGuidance) return skillUsageGuidance
      if (text === legacy) return 'Preserve historical sources; keep secrets and temporary debugging logs out of docs.'
      if (text === legacyMetadata) return ''
      if (text === formerDiscoveryGuidance || text === 'Before acting, follow applicable project instructions and read the project README. Use Documents entrypoints, then scan document paths and frontmatter description fields to select only the current documents relevant to the task before reading their bodies. Do not use MOC navigation or require map registration. If a referenced path is missing, report it instead of guessing another project.' || text === 'Use Documents entrypoints and maps to find only the current documents relevant to the task.') {
        return `- Before work, follow project instructions, read the project README, and use Documents entrypoints.
- Scan wiki paths and frontmatter descriptions. Search other docs by path, heading, or text. Read only relevant current sections. MOC navigation and registration are optional.
- Report missing referenced paths and stay in the current project.`
      }
      if (text === 'Update map links for new or moved documents.') return 'For new or moved documents, no MOC update is required.'
      if (text.startsWith('Before an authorized commit, record a brief task purpose and explicit changed file paths ')) {
        return line.replace('using the supplied Change intent recorder, after updating canonical docs.', 'using the supplied Change intent recorder, after any required canonical documentation updates.')
      }
      return line
    }).join('\n')
  }
  return content
}

function region(content: string, key: GuidanceRegionKey) {
  const [start, end] = markers(key)
  const from = content.indexOf(start), closing = content.indexOf(end)
  if (from < 0 && closing < 0) return null
  if (from < 0 || closing < from + start.length || content.indexOf(start, from + start.length) >= 0 || content.indexOf(end, closing + end.length) >= 0) {
    throw new GuidanceError('설정 구간을 읽을 수 없습니다. 파일 보기에서 중복되거나 누락된 설정 표시를 확인하세요.', 409)
  }
  return { from, to: closing + end.length, text: content.slice(from + start.length, closing).trim() }
}

/** Keep unrecognized and damaged guidance intact in the required reading for the turn. */
export function guidanceSections(content: string) {
  const sections: { key?: GuidanceRegionKey; text: string }[] = []
  let offset = 0
  try {
    const blocks = regionKeys.flatMap(key => {
      const block = region(content, key)
      return block ? [{ ...block, key }] : []
    }).sort((a, b) => a.from - b.from)
    for (const block of blocks) {
      if (block.from < offset) return [{ text: content, key: undefined }]
      sections.push({ text: content.slice(offset, block.from) }, { key: block.key, text: block.text })
      offset = block.to
    }
  } catch { return [{ text: content, key: undefined }] }
  sections.push({ text: content.slice(offset) })
  return sections
}

function isolatedRegion(content: string, key: GuidanceRegionKey) {
  const block = region(content, key)
  if (!block) return null
  for (const otherKey of regionKeys) {
    if (otherKey === key) continue
    const other = region(content, otherKey)
    if (other && other.from < block.to && block.from < other.to) return null
  }
  return block
}

function withoutRetiredBranchGuidance(content: string): string {
  const block = isolatedRegion(content, 'branch')
  if (block) return content.slice(0, block.from) + content.slice(block.to)
  if (markers('branch').some(marker => content.includes(marker))) {
    throw new GuidanceError('이전 브랜치 설정 구간이 손상되었습니다. 파일 보기에서 설정 표시를 확인하세요.', 409)
  }
  return content
}

function withoutRetiredBuildVerificationGuidance(content: string): string {
  const block = isolatedRegion(content, 'buildVerification')
  if (block) return content.slice(0, block.from) + content.slice(block.to)
  if (markers('buildVerification').some(marker => content.includes(marker))) {
    throw new GuidanceError('이전 빌드 검증 설정 구간이 손상되었습니다. 파일 보기에서 설정 표시를 확인하세요.', 409)
  }
  return content
}

function capacityRetrySettings(content: string): AgentCapacityRetrySettings {
  try {
    const block = isolatedRegion(content, 'capacityRetry')
    const metadata = block?.text.match(/^<!-- mew:agent-capacity-retry:v1 (.+) -->$/)
    const value: unknown = metadata && JSON.parse(metadata[1])
    if (value && !agentCapacityRetryValidationError(value)) return { ...value as AgentCapacityRetrySettings }
  } catch { /* Invalid or damaged metadata uses the safe default policy. */ }
  return { ...defaultAgentCapacityRetrySettings }
}

function snapshot(content: string): GuidanceSnapshot {
  const settings = {} as GuidanceSnapshot['settings']
  for (const key of Object.keys(guidanceOptions) as GuidanceKey[]) {
    try {
      const block = region(content, key)
      const preset = defaultPresets[key] ?? 'inherit'
      settings[key] = !block || formerSettingDefaults[key]?.includes(block.text)
        ? preset
        : Object.entries(guidanceOptions[key]).find(([, text]) => text === block.text)?.[0] ?? 'custom'
    } catch { settings[key] = 'custom' }
  }
  let instructions = ''
  try { instructions = region(content, 'instructions')?.text ?? '' } catch { /* Keep file editing available for damaged markers. */ }
  return { path: agentGuidancePath(), content, revision: revisionOf(content), instructions, settings, capacityRetry: capacityRetrySettings(content) }
}

export function agentGuidanceSettings(): GuidanceSnapshot {
  return snapshot(fs.readFileSync(ensureAgentGuidance(), 'utf8'))
}

export function updateAgentGuidance(input: unknown): GuidanceSnapshot {
  const value = input as { key?: unknown; value?: unknown; revision?: unknown } | null
  if (!value || typeof value.key !== 'string' || (!['instructions', 'capacityRetry'].includes(value.key) && !Object.hasOwn(guidanceOptions, value.key))) throw new GuidanceError('올바른 설정 항목을 선택하세요.')
  const key = value.key as Exclude<GuidanceRegionKey, 'branch' | 'buildVerification'>
  if (typeof value.revision !== 'string') throw new GuidanceError('올바른 설정값을 선택하세요.')
  let text: string
  if (key === 'instructions') {
    if (typeof value.value !== 'string' || value.value.length > 8000 || /<!--\s*\/?mew:agent-setting:/.test(value.value)) throw new GuidanceError('추가 지침은 설정 구간 표시 없이 최대 8,000자로 입력하세요.')
    text = value.value.trim()
  } else if (key === 'capacityRetry') {
    const validationError = agentCapacityRetryValidationError(value.value)
    if (validationError) throw new GuidanceError(validationError)
    text = agentCapacityRetryMetadata(value.value as AgentCapacityRetrySettings)
  } else {
    const options = guidanceOptions[key] as Record<string, string>
    if (typeof value.value !== 'string' || !Object.hasOwn(options, value.value)) throw new GuidanceError('올바른 설정값을 선택하세요.')
    text = options[value.value]
  }
  const current = agentGuidanceSettings()
  if (current.revision !== value.revision) throw new GuidanceError('지침 파일이 변경되었습니다. 다시 불러온 뒤 설정을 변경하세요.', 409)
  // Validate every region before writing so damaged/nested markers never consume other instructions.
  const regions = regionKeys.map(k => region(current.content, k)).filter(r => r !== null).sort((a, b) => a.from - b.from)
  if (regions.some((r, i) => i > 0 && r.from < regions[i - 1].to)) throw new GuidanceError('설정 구간이 겹칩니다. 파일 보기에서 설정 표시를 확인하세요.', 409)
  const block = region(current.content, key), [start, end] = markers(key)
  const replacement = text ? `${start}\n${text}\n${end}` : ''
  const content = block
    ? current.content.slice(0, block.from) + replacement + current.content.slice(block.to)
    : replacement ? current.content + `${current.content.endsWith('\n\n') || !current.content ? '' : current.content.endsWith('\n') ? '\n' : '\n\n'}${replacement}\n` : current.content
  writeFileAtomic(agentGuidancePath(), content)
  return snapshot(content)
}
