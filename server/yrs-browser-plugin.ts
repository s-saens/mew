import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

// ywasm publishes wasm-bindgen's Node loader only. Keep the installed glue and
// binary together in one lazy chunk, including in remote and native WebViews.
export function yrsBrowserPlugin() {
  const id = '\0mew:yrs-browser'
  return {
    name: 'mew-yrs-browser',
    enforce: 'pre' as const,
    resolveId(name: string) { if (name === 'ywasm') return id },
    load(name: string) {
      if (name !== id) return
      const require = createRequire(import.meta.url)
      const js = readFileSync(require.resolve('ywasm'), 'utf8')
      const bytes = readFileSync(require.resolve('ywasm/ywasm_bg.wasm'), 'base64')
      const start = js.indexOf('const wasmPath =')
      const end = js.indexOf('const wasmModule =', start)
      if (start < 0 || end < 0) throw new Error('Unsupported ywasm bootstrap')
      const glue = js.slice(0, start).replace(/^exports\.(\w+) = \1;$/gm, 'export { $1 };')
      if (/\b(?:require\(|exports\.)/.test(glue)) throw new Error('Unsupported ywasm exports')
      return glue + `
        const encoded = "${bytes}";
        function decode() {
          if (Uint8Array.fromBase64) return Uint8Array.fromBase64(encoded);
          const raw = atob(encoded);
          const data = new Uint8Array(raw.length);
          for (let i = 0; i < raw.length; i++) data[i] = raw.charCodeAt(i);
          return data;
        }
        const wasmBytes = decode();
      ` + js.slice(end)
    },
  }
}
