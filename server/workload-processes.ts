// Standalone inventory. Never log the process rows, including on a failed lookup.
import fs from 'node:fs'
import path from 'node:path'
import { BUNDLES } from './bundle-freshness.mjs'
import { readUpdateProcessImages, type ProcessImage } from './platform/update-process-inventory.ts'

type Row = ProcessImage & { parent: number; cwd: string }

export function countRoles(rows: Row[], directory = import.meta.dirname) {
  const counts = { server: 0, supervisor: 0, adapter: 0, provider: 0, builtinNode: 0, builtinRust: 0, sharedRust: 0, sharedWithChild: 0, sharedWithoutChild: 0 }
  const parents = new Set(rows.map(row => row.parent))
  const supervisors = new Set<number>()
  const adapters = new Set<number>()
  const scripts = (entry: typeof BUNDLES.host) => [entry.source, entry.bundle].map(name => path.join(directory, name))
  const hosts = scripts(BUNDLES.host)
  const servers = [...scripts(BUNDLES.serve), path.join(directory, 'start.mjs')]
  const shared = scripts(BUNDLES.sharedMcp)
  const native = path.resolve(directory, '../native/mcp-relay/mew-mcp-relay')
  const sharedNative = path.resolve(directory, '../native/shared-mcp-relay/mew-shared-mcp-relay')
  for (const { pid, args, executable, cwd } of rows) {
    if (executable === sharedNative && args[1] !== '--protocol') { counts.sharedRust++; continue }
    if (executable === native) { counts.builtinRust++; continue }
    if (!/^node(js)?$/.test(path.basename(executable))) continue
    let i = 1
    while (/^(--max-semi-space-size=\d+|--use-system-ca)$/.test(args[i])) i++
    if (!args[i] || args[i].startsWith('-')) continue
    const script = path.resolve(cwd, args[i])
    if (hosts.includes(script) && args[i + 1] === '--host') supervisors.add(pid)
    else if (servers.includes(script)) counts.server++
    else if (script === path.join(directory, 'mcp-line-relay.mjs')) counts.builtinNode++
    else if (shared.includes(script) && args[i + 1] !== '') counts[parents.has(pid) ? 'sharedWithChild' : 'sharedWithoutChild']++
  }
  // Restrict third-party processes to known Mew parents. A provider may itself run other tools.
  for (const row of rows) {
    if (supervisors.has(row.parent) && /(?:^|[/])(?:codex-acp|claude-agent-acp)(?:[/]|$)/.test(row.args[1] ?? '')) adapters.add(row.pid)
  }
  counts.supervisor = supervisors.size
  counts.adapter = adapters.size
  counts.provider = rows.filter(row => adapters.has(row.parent) && /^(codex|claude)$/.test(path.basename(row.executable))).length
  return counts
}

export async function liveRoles() {
  if (process.platform !== 'linux') throw new Error('This snapshot requires Linux procfs')
  const rows: Row[] = []
  for (const image of await readUpdateProcessImages()) {
    try {
      const directory = '/proc/' + image.pid
      const stat = fs.readFileSync(directory + '/stat', 'utf8')
      const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
      if (fields[19] !== image.start) continue
      rows.push({ ...image, parent: Number(fields[1]), cwd: fs.readlinkSync(directory + '/cwd') })
    } catch { /* process exited or became inaccessible */ }
  }
  return countRoles(rows)
}

if (import.meta.main) console.log(JSON.stringify({ type: 'mew.processes', ...await liveRoles() }))
