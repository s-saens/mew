export interface TerminalBufferLineLike {
  isWrapped: boolean
  translateToString(trimRight?: boolean): string
}

export interface TerminalBufferLike {
  length: number
  getLine(y: number): TerminalBufferLineLike | undefined
}

/**
 * Serialize an xterm buffer into plain text for full-session copying.
 * Soft-wrapped rows are rejoined into their original logical line, and
 * trailing blank lines at the bottom of the viewport are removed.
 */
export function serializeTerminalBuffer(buffer: TerminalBufferLike): string {
  const lines: string[] = []
  for (let i = 0; i < buffer.length; i++) {
    const line = buffer.getLine(i)
    if (!line) {
      lines.push('')
      continue
    }
    const nextWrapped = i + 1 < buffer.length && Boolean(buffer.getLine(i + 1)?.isWrapped)
    const text = line.translateToString(!nextWrapped)
    if (line.isWrapped && lines.length > 0) {
      lines[lines.length - 1] += text
      if (!nextWrapped) lines[lines.length - 1] = lines[lines.length - 1].trimEnd()
    } else {
      lines.push(text)
    }
  }
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  return lines.join('\n')
}
