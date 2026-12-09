export type AntigravityInstructionsState = { disableMewInstructions: boolean }

export class AntigravityInstructionsError extends Error {
  readonly status = 400
}

export function parseAntigravityInstructionsState(input: unknown): AntigravityInstructionsState {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new AntigravityInstructionsError('Invalid Antigravity instructions setting')
  }
  const record = input as Record<string, unknown>
  if (typeof record.disableMewInstructions !== 'boolean') {
    throw new AntigravityInstructionsError('Invalid Antigravity instructions setting')
  }
  return { disableMewInstructions: record.disableMewInstructions }
}
