// Production server entry: runs server/serve.bundle.mjs while it is current, else serve.ts. ADR 0249.
import { pathToFileURL } from 'node:url'
import { BUNDLES, currentScript } from './bundle-freshness.mjs'

await import(pathToFileURL(currentScript(BUNDLES.serve)).href)
