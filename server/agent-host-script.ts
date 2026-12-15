// Which file runs an agent host: the memory-saving bundle while it is current, else the source. ADR 0239.
import path from 'node:path'
import { BUNDLES, currentScript } from './bundle-freshness.mjs'

export const HOST_SOURCE = BUNDLES.host.source
export const HOST_BUNDLE = BUNDLES.host.bundle
/** JSON list of the bundle's input files, relative to the server directory. */
export const HOST_INPUTS = BUNDLES.host.inputs

export const hostScripts = (dir = import.meta.dirname) => [path.join(dir, HOST_SOURCE), path.join(dir, HOST_BUNDLE)]

export const isHostScriptName = (file: string) => [HOST_SOURCE, HOST_BUNDLE].includes(path.basename(file))

export const agentHostScript = (dir = import.meta.dirname): string => currentScript(BUNDLES.host, dir)
