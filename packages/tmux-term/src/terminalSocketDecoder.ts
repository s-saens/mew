export function createTerminalSocketDecoder() {
  const decoder = new TextDecoder()
  let binaryProtocol = false
  return (data: unknown): { output?: string } => {
    if (data instanceof ArrayBuffer) {
      const output = decoder.decode(data, { stream: true })
      if (!binaryProtocol && output === 'mew-terminal-v2') { binaryProtocol = true; return {} }
      return { output }
    }
    if (typeof data !== 'string') return {}
    if (!binaryProtocol) return { output: data }
    return {}
  }
}
