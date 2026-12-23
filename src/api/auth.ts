import type { Capabilities } from '../../shared/access-policy'
import { mewFetch } from '../utils/remote-transport.ts'
import { json } from './response.ts'

export type Role = 'owner' | 'manager' | 'member' | 'guest'

export interface AuthStatus {
  authenticated: boolean
  accountId?: string | null
  email: string | null
  role: Role
  mustChangePassword: boolean
  displayName: string | null
  avatarDataUrl: string | null
  hasPassword?: boolean
  mfaEnabled?: boolean
  authenticationMethod?: 'password' | 'mewlink' | null
  capabilities?: Capabilities
  accessRevision?: string
  setupRequired?: boolean
}

export type LoginResult =
  | { ok: true; mfaRequired: true; mfaToken: string }
  | { ok: true; mfaRequired?: false; email: string; role: Role; mustChangePassword: boolean; usedRecoveryCode?: boolean }

export interface MfaStatusResponse {
  managedBy: 'local' | 'mewlink'
  settingsUrl?: string
  enabled: boolean
  hasRecoveryCodes: boolean
  recoveryCodeCount: number
}

export interface TotpEnrollmentStart {
  challengeId: string
  secret: string
  uri: string
  qr: string
}

export interface SessionDevice {
  id: string
  current: boolean
  deviceLabel: string
  browser: string
  os: string
  authenticationMethod: 'password' | 'mewlink'
  trustedDevice: boolean
  createdAt: number
  lastActiveAt: number
  expiresAt: number
}

export const GUEST_AUTH: AuthStatus = { authenticated: false, email: null, role: 'guest', mustChangePassword: false, displayName: null, avatarDataUrl: null }

export function fetchAuthStatus(): Promise<AuthStatus> {
  return mewFetch('/api/auth/me').then(json<AuthStatus>)
}

export function verifySetupToken(token: string): Promise<{ ok: true }> {
  return mewFetch('/api/auth/setup/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  }).then(json<{ ok: true }>)
}

export function createFirstOwner(token: string, email: string, password: string): Promise<AuthStatus> {
  return mewFetch('/api/auth/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, email, password }),
  }).then(json<AuthStatus>)
}

export function startMewlinkSetup(token: string): Promise<{ url: string }> {
  return mewFetch('/api/auth/mewlink/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  }).then(json<{ url: string }>)
}

export function completeMewlinkSetup(token: string): Promise<AuthStatus> {
  return mewFetch('/api/auth/mewlink/setup/complete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  }).then(json<AuthStatus>)
}

export function login(email: string, password: string): Promise<LoginResult> {
  return mewFetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  }).then(json<LoginResult>)
}

export function verifyLoginMfa(mfaToken: string, code: string): Promise<LoginResult> {
  return mewFetch('/api/auth/login/mfa', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mfaToken, code }),
  }).then(json<LoginResult>)
}

export function logout(): Promise<{ ok: true }> {
  return mewFetch('/api/auth/logout', { method: 'POST' }).then(json<{ ok: true }>)
}

export function changePassword(currentPassword: string, newPassword: string): Promise<{ ok: true }> {
  return mewFetch('/api/auth/change-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ currentPassword, newPassword }),
  }).then(json<{ ok: true }>)
}

export function fetchMfaStatus(): Promise<MfaStatusResponse> {
  return mewFetch('/api/auth/mfa').then(json<MfaStatusResponse>)
}

export function startTotpSetup(): Promise<TotpEnrollmentStart> {
  return mewFetch('/api/auth/mfa/totp/start', { method: 'POST' }).then(json<TotpEnrollmentStart>)
}

export function finishTotpSetup(challengeId: string, code: string): Promise<{ ok: true; recoveryCodes: string[] }> {
  return mewFetch('/api/auth/mfa/totp/finish', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ challengeId, code }),
  }).then(json<{ ok: true; recoveryCodes: string[] }>)
}

export function regenerateMfaRecoveryCodes(proof: { password?: string; code?: string }): Promise<{ ok: true; recoveryCodes: string[] }> {
  return mewFetch('/api/auth/mfa/recovery/regenerate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(proof),
  }).then(json<{ ok: true; recoveryCodes: string[] }>)
}

export function disableMfa(proof: { password?: string; code?: string }): Promise<{ ok: true }> {
  return mewFetch('/api/auth/mfa/totp', {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(proof),
  }).then(json<{ ok: true }>)
}

export function fetchSessions(): Promise<{ sessions: SessionDevice[] }> {
  return mewFetch('/api/auth/sessions').then(json<{ sessions: SessionDevice[] }>)
}

export function revokeSession(id: string): Promise<{ ok: true; loggedOutCurrent: boolean }> {
  return mewFetch(`/api/auth/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }).then(json<{ ok: true; loggedOutCurrent: boolean }>)
}

export function revokeOtherSessions(): Promise<{ ok: true; revoked: number }> {
  return mewFetch('/api/auth/sessions/revoke-others', { method: 'POST' }).then(json<{ ok: true; revoked: number }>)
}
