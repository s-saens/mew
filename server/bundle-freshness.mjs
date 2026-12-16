// Which file a Node entry runs: its memory-saving bundle while current, else the TypeScript source.
// Plain JavaScript so server/start.mjs can choose before any TypeScript loads. ADRs 0239 and 0249.
import fs from 'node:fs'
import path from 'node:path'

/** Bundled entries, relative to the server directory. `inputs` lists every bundled file. */
export const BUNDLES = {
  host: { source: 'agentHost.ts', bundle: 'agentHost.bundle.mjs', inputs: 'agentHost.bundle.inputs.json' },
  serve: { source: 'serve.ts', bundle: 'serve.bundle.mjs', inputs: 'serve.bundle.inputs.json' },
  sharedMcp: { source: 'shared-mcp-stdio.ts', bundle: 'shared-mcp-stdio.bundle.mjs', inputs: 'shared-mcp-stdio.bundle.inputs.json' },
}

/** @param {{ source: string, bundle: string, inputs: string }} entry */
export function currentScript(entry, dir = import.meta.dirname) {
  const source = path.join(dir, entry.source), bundle = path.join(dir, entry.bundle)
  try {
    const built = fs.statSync(bundle).mtimeMs
    const inputs = JSON.parse(fs.readFileSync(path.join(dir, entry.inputs), 'utf8'))
    // ponytail: mtime comparison, a hash of the inputs if restored mtimes ever mislead it
    if (inputs.every(input => fs.statSync(path.resolve(dir, input)).mtimeMs <= built)) return bundle
  } catch { /* No bundle, or an input moved: run the source. */ }
  return source
}
