import type { MewUpdateProgress } from './mewUpdate.ts'

export type SupervisedUpdateResult = {
  ok: boolean
  version?: string
  switching?: boolean
  error?: string
}

export type SupervisedUpdateBridge = {
  requestUpdate(version: string, startedAt: number, onProgress?: (progress: MewUpdateProgress) => void): Promise<SupervisedUpdateResult>
}

let bridge: SupervisedUpdateBridge | null = null
let active = false

export function setSupervisedUpdateBridge(next: SupervisedUpdateBridge | null): void {
  bridge = next
  if (!next) active = false
}

export function isSupervisedUpdateAvailable(): boolean {
  return bridge !== null
}

export function isSupervisedUpdateRunning(): boolean {
  return active
}

export async function requestSupervisedUpdate(
  version: string,
  startedAt: number,
  onProgress?: (progress: MewUpdateProgress) => void,
): Promise<SupervisedUpdateResult> {
  if (!bridge) {
    return { ok: false, error: '이 설치 환경에서는 런처 자동 업데이트를 사용할 수 없습니다.' }
  }
  if (active) {
    return { ok: false, error: '이미 업데이트가 진행 중입니다.' }
  }
  active = true
  try {
    return await bridge.requestUpdate(version, startedAt, onProgress)
  } finally {
    active = false
  }
}
