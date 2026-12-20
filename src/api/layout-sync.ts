import {
  normalizeDesktopLayout,
  parseLayoutPresets,
  type DesktopLayoutState,
  type LayoutPreset,
} from '../../shared/layout-presets.ts'
import { mewFetch } from '../utils/remote-transport.ts'
import { json } from './response.ts'

export async function fetchAccountLayoutPresets(signal?: AbortSignal): Promise<LayoutPreset[] | null> {
  const data = await mewFetch('/api/user-ui/layout-presets', { signal }).then(json<{ state?: unknown }>)
  return data?.state === null || data?.state === undefined ? null : parseLayoutPresets(data.state)
}

export async function saveAccountLayoutPresets(state: LayoutPreset[], initialize = false): Promise<LayoutPreset[]> {
  const data = await mewFetch('/api/user-ui/layout-presets', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ state, initialize }),
  }).then(json<{ state?: unknown }>)
  return parseLayoutPresets(data?.state) ?? state
}

export async function fetchAccountDesktopLayout(signal?: AbortSignal): Promise<DesktopLayoutState | null> {
  const data = await mewFetch('/api/user-ui/desktop-layout', { signal }).then(json<{ state?: unknown }>)
  return data?.state === null || data?.state === undefined ? null : normalizeDesktopLayout(data.state)
}

export async function saveAccountDesktopLayout(state: DesktopLayoutState, initialize = false): Promise<DesktopLayoutState> {
  const data = await mewFetch('/api/user-ui/desktop-layout', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ state, initialize }),
  }).then(json<{ state?: unknown }>)
  return normalizeDesktopLayout(data?.state) ?? state
}
