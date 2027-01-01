import { Check } from 'iconoir-react'
import type { McpManagedServer } from '../../shared/mcp-management'
import { popupBox, SettingsTabs } from './agent-settings-list'
import type { McpManagerCopy } from './mcp-manager-copy'

const input = 'min-h-8 min-w-0 rounded border border-edge-strong bg-surface/75 px-2.5 text-xs text-ink placeholder:text-ink-secondary pointer-coarse:min-h-9'

export type McpConnectionMode = 'url' | 'stdio' | 'json'

export interface McpRemotePreset {
  id: string
  label: string
  name: string
  url: string
  description: keyof McpManagerCopy
}

export const MCP_REMOTE_PRESETS: readonly McpRemotePreset[] = [
  { id: 'github', label: 'GitHub', name: 'github', url: 'https://api.githubcopilot.com/mcp/', description: 'svcGithub' },
  { id: 'supabase', label: 'Supabase', name: 'supabase', url: 'https://mcp.supabase.com/mcp', description: 'svcSupabase' },
  { id: 'linear', label: 'Linear', name: 'linear', url: 'https://mcp.linear.app/mcp', description: 'svcLinear' },
  { id: 'notion', label: 'Notion', name: 'notion', url: 'https://mcp.notion.com/mcp', description: 'svcNotion' },
  { id: 'sentry', label: 'Sentry', name: 'sentry', url: 'https://mcp.sentry.dev/mcp', description: 'svcSentry' },
  { id: 'cloudflare', label: 'Cloudflare', name: 'cloudflare', url: 'https://mcp.cloudflare.com/mcp', description: 'svcCloudflare' },
]

export function parseEnvLines(text: string): Record<string, string> {
  const env: Record<string, string> = {}
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const idx = line.indexOf('=')
    if (idx <= 0) continue
    const key = line.slice(0, idx).trim()
    const value = line.slice(idx + 1).trim()
    if (key) env[key] = value
  }
  return env
}

export function buildMcpConnectionConfig({
  mode,
  url,
  json,
  command,
  argsText,
  cwdText,
  envText,
}: {
  mode: McpConnectionMode
  url: string
  json: string
  command: string
  argsText: string
  cwdText: string
  envText: string
}): string {
  if (mode === 'json') return json
  if (mode === 'stdio') {
    const args = argsText.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
    const env = parseEnvLines(envText)
    return JSON.stringify({
      type: 'stdio',
      command: command.trim(),
      args,
      ...(cwdText.trim() ? { cwd: cwdText.trim() } : {}),
      ...(Object.keys(env).length ? { env } : {}),
    }, null, 2)
  }
  return JSON.stringify({ type: 'http', url: url.trim() }, null, 2)
}

interface ConnectionFieldsProps {
  copy: McpManagerCopy
  mode: McpConnectionMode
  name: string
  url: string
  json: string
  command: string
  argsText: string
  cwdText: string
  envText: string
  busy: boolean
  onMode: (value: McpConnectionMode) => void
  onName: (value: string) => void
  onUrl: (value: string) => void
  onJson: (value: string) => void
  onCommand: (value: string) => void
  onArgsText: (value: string) => void
  onCwdText: (value: string) => void
  onEnvText: (value: string) => void
}

export function McpConnectionFields({
  copy, mode, name, url, json, command, argsText, cwdText, envText, busy,
  onMode, onName, onUrl, onJson, onCommand, onArgsText, onCwdText, onEnvText,
}: ConnectionFieldsProps) {
  return <div className="space-y-3">
    <SettingsTabs label={copy.connectionType} value={mode} disabled={busy} onChange={onMode} options={[{ value: 'url', label: copy.typeUrl }, { value: 'stdio', label: copy.typeStdio }, { value: 'json', label: copy.typeJson }]} />
    <label className="block space-y-1 text-xs text-ink-secondary"><span>{copy.connectionName}</span><input aria-label={copy.connectionName} className={`${input} w-full`} value={name} disabled={busy} onChange={event => onName(event.target.value)} autoComplete="off" placeholder="my-server" /></label>
    {mode === 'json'
      ? <label className="block space-y-1 text-xs text-ink-secondary"><span>{copy.config}</span><textarea aria-label={copy.config} spellCheck={false} className="min-h-56 w-full resize-y rounded border border-edge-strong bg-surface/75 p-2 font-mono text-xs leading-relaxed text-ink focus:outline-2 focus:outline-accent" value={json} disabled={busy} onChange={event => onJson(event.target.value)} /></label>
      : mode === 'stdio' ? <>
        <label className="block space-y-1 text-xs text-ink-secondary"><span>{copy.command}</span><input aria-label={copy.command} className={`${input} w-full font-mono`} value={command} disabled={busy} onChange={event => onCommand(event.target.value)} autoComplete="off" placeholder="npx" /></label>
        <label className="block space-y-1 text-xs text-ink-secondary"><span>{copy.args}</span><textarea aria-label={copy.args} spellCheck={false} className="min-h-20 w-full resize-y rounded border border-edge-strong bg-surface/75 p-2 font-mono text-xs leading-relaxed text-ink focus:outline-2 focus:outline-accent" value={argsText} disabled={busy} onChange={event => onArgsText(event.target.value)} placeholder={'-y\n@modelcontextprotocol/server-filesystem\n/path/to/dir'} /></label>
        <label className="block space-y-1 text-xs text-ink-secondary"><span>{copy.cwd}</span><input aria-label={copy.cwd} className={`${input} w-full font-mono`} value={cwdText} disabled={busy} onChange={event => onCwdText(event.target.value)} autoComplete="off" placeholder="/path/to/workspace" /></label>
        <label className="block space-y-1 text-xs text-ink-secondary"><span>{copy.env}</span><textarea aria-label={copy.env} spellCheck={false} className="min-h-16 w-full resize-y rounded border border-edge-strong bg-surface/75 p-2 font-mono text-xs leading-relaxed text-ink focus:outline-2 focus:outline-accent" value={envText} disabled={busy} onChange={event => onEnvText(event.target.value)} placeholder={'API_TOKEN=${MY_API_TOKEN}'} /></label>
        <p className="text-[11px] text-ink-secondary">{copy.envHint}</p>
      </>
      : <label className="block space-y-1 text-xs text-ink-secondary"><span>{copy.url}</span><input type="url" aria-label={copy.url} className={`${input} w-full`} value={url} disabled={busy} onChange={event => onUrl(event.target.value)} autoComplete="off" placeholder="https://mcp.example.com/mcp" /></label>}
  </div>
}

/** Saved summaries keep only the origin of an address, so a preset is matched by origin. */
export function serverForPreset(preset: McpRemotePreset, servers: readonly McpManagedServer[]) {
  const origin = new URL(preset.url).origin
  return servers.find(server => server.transport !== 'stdio' && server.endpoint.startsWith(origin))
}

export function McpServicePicker({ copy, servers, busy, onPick }: {
  copy: McpManagerCopy
  servers: readonly McpManagedServer[]
  busy: boolean
  onPick: (preset: McpRemotePreset, existing?: McpManagedServer) => void
}) {
  return <ul aria-label={copy.chooseService} className="grid gap-1.5 sm:grid-cols-2">{MCP_REMOTE_PRESETS.map(preset => {
    const existing = serverForPreset(preset, servers)
    return <li key={preset.id}><button type="button" aria-label={preset.label} disabled={busy} onClick={() => onPick(preset, existing)} className={`flex min-h-12 w-full items-center gap-2 px-3 py-2 text-left text-xs hover:bg-ink/10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent disabled:opacity-40 ${popupBox}`}>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5"><span className="font-medium text-ink">{preset.label}</span><span className="text-[11px] text-ink-secondary">{copy[preset.description]}</span></span>
      {existing && <span className="flex shrink-0 items-center gap-1 text-[11px] text-ink-secondary"><Check width={12} height={12} aria-hidden />{copy.added}</span>}
    </button></li>
  })}</ul>
}
