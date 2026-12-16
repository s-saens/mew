// Caps the young generation of agent supervisors and Node ACP adapters without leaking the cap to their children. ADR 0251.
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { ADAPTER_HEAP_FLAG, withoutOptions } from './adapter-heap-preload.mjs'

const PRELOAD = `--import=${pathToFileURL(path.join(import.meta.dirname, 'adapter-heap-preload.mjs')).href}`
/** npm shims of the pinned Node adapters; any other command may not be Node at all. */
const NODE_ADAPTERS = new Set(['claude-agent-acp', 'codex-acp'])

export const isNodeAdapter = (command: string): boolean => NODE_ADAPTERS.has(path.win32.basename(command).replace(/\.cmd$/i, ''))

export function withNodeHeapLimit(nodeOptions: string | undefined): string {
  return [withoutOptions(nodeOptions, [PRELOAD, ADAPTER_HEAP_FLAG]), ADAPTER_HEAP_FLAG, PRELOAD].filter(Boolean).join(' ')
}
