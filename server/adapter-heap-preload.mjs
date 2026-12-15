// Preloaded into Mew's bundled Node ACP adapters with NODE_OPTIONS, next to ADAPTER_HEAP_FLAG.
// V8 reads the flag at startup; this preload then removes both from the environment so the
// runtime CLI, its tools, and user builds do not inherit a small young generation. ADR 0251.
export const ADAPTER_HEAP_FLAG = '--max-semi-space-size=4'

/** Drops the given NODE_OPTIONS tokens, keeping the user's own options in order. */
export function withoutOptions(nodeOptions, tokens) {
  return (nodeOptions ?? '').split(/\s+/).filter(option => option && !tokens.includes(option)).join(' ')
}

const self = `--import=${import.meta.url}`
if (process.env.NODE_OPTIONS?.includes(self)) {
  const rest = withoutOptions(process.env.NODE_OPTIONS, [self, ADAPTER_HEAP_FLAG])
  if (rest) process.env.NODE_OPTIONS = rest
  else delete process.env.NODE_OPTIONS
}
