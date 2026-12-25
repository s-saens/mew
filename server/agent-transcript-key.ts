import crypto from 'node:crypto'

export function transcriptKey(runtime: string, cwd: string, sessionId: string): string {
  return crypto.createHash('sha256').update(JSON.stringify([runtime, cwd, sessionId])).digest('hex')
}
