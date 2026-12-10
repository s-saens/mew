// Which file runs an agent host: the memory-saving bundle while it is current, else the source. ADR 0239.
import fs from 'node:fs'
import path from 'node:path'

export const HOST_SOURCE = 'agentHost.ts'
export const HOST_BUNDLE = 'agentHost.bundle.mjs'
/** JSON list of the bundle's input files, relative to the server directory. */
export const HOST_INPUTS = 'agentHost.bundle.inputs.json'

export const hostScripts = (dir = import.meta.dirname) => [path.join(dir, HOST_SOURCE), path.join(dir, HOST_BUNDLE)]

export const isHostScriptName = (file: string) => [HOST_SOURCE, HOST_BUNDLE].includes(path.basename(file))

export function agentHostScript(dir = import.meta.dirname): string {
  const [source, bundle] = hostScripts(dir)
  try {
    const built = fs.statSync(bundle).mtimeMs
    const inputs: string[] = JSON.parse(fs.readFileSync(path.join(dir, HOST_INPUTS), 'utf8'))
    // ponytail: mtime comparison, a hash of the inputs if restored mtimes ever mislead it
    if (inputs.every(input => fs.statSync(path.resolve(dir, input)).mtimeMs <= built)) return bundle
  } catch { /* No bundle, or an input moved: run the source. */ }
  return source
}
