import type { AntigravityInstructionsState } from '../../shared/antigravity-instructions.ts'
import { mewFetch } from '../utils/remote-transport.ts'
import { json } from './response.ts'

export async function fetchAntigravityInstructions(signal?: AbortSignal): Promise<AntigravityInstructionsState | null> {
  const data = await mewFetch('/api/user-ui/antigravity-instructions', { signal }).then(json<{ state?: unknown }>)
  const candidate = data?.state
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return null
  const value = (candidate as { disableMewInstructions?: unknown }).disableMewInstructions
  return typeof value === 'boolean' ? { disableMewInstructions: value } : null
}

export async function saveAntigravityInstructions(state: AntigravityInstructionsState, initialize = false): Promise<AntigravityInstructionsState> {
  const data = await mewFetch('/api/user-ui/antigravity-instructions', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ state, initialize }),
  }).then(json<{ state?: AntigravityInstructionsState }>)
  return data?.state && typeof data.state.disableMewInstructions === 'boolean' ? data.state : state
}
