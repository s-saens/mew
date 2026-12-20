import { randomBytes } from 'node:crypto'
import {
  mewlinkIdentityKey, parseMewlinkIdentity, type MewlinkIdentity, type MewlinkIdentityLink,
  type MewlinkAccessStatus, type MewlinkAccessOverview,
} from '../shared/mewlink-identity.ts'
import {
  activeOwnerId, mutateAccountDirectory, ownerMewlinkLinks, readOwnerMewlinkState,
  type AuthenticatedSession,
} from './auth.ts'
import { accessChanges } from './access-policy.ts'
import type { RemoteRegistration } from './remote-access-state.ts'

export class MewlinkAccessError extends Error {
  status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}

export function resolveMewlinkSession(value: MewlinkIdentity): AuthenticatedSession | null {
  const identity = parseMewlinkIdentity(value)
  if (!identity) return null
  const { owner, links } = readOwnerMewlinkState()
  if (!owner || links.length !== 1 || mewlinkIdentityKey(links[0].identity) !== mewlinkIdentityKey(identity)) return null
  return {
    email: owner.email, user: { ...owner.record, mustChangePassword: false },
    authenticationMethod: 'mewlink', credentialId: links[0].id,
  }
}

export function getMewlinkAccessStatus(value: MewlinkIdentity | null): MewlinkAccessStatus {
  const identity = value && parseMewlinkIdentity(value)
  if (!identity) return { identity: null, state: 'unavailable' }
  const session = resolveMewlinkSession(identity)
  return session ? { identity, state: 'approved', accountId: session.email } : { identity, state: 'unlinked' }
}

export function listMewlinkAccess(): MewlinkAccessOverview {
  return { requests: [], links: readOwnerMewlinkState().links }
}

/** Binding a central identity requires a verified transport and the owner's password session. */
export function linkMewlinkToAccount(value: MewlinkIdentity, accountId: string, previousAccountId: unknown): MewlinkIdentityLink {
  const identity = parseMewlinkIdentity(value)
  if (!identity) throw new MewlinkAccessError(400, '올바르지 않은 Mewlink 계정입니다')
  const link = mutateAccountDirectory(data => {
    const credential = data.passwordCredentials[accountId]
    if (activeOwnerId(data) !== accountId || !credential?.hash || credential.mustChangePassword) {
      throw new MewlinkAccessError(403, '소유자 이메일 계정으로 로그인한 뒤 연결하세요')
    }
    const key = mewlinkIdentityKey(identity)
    const previous = Object.values(data.mewlinkIdentities).find(entry => mewlinkIdentityKey(entry.identity) === key)
    if (previous && previous.accountId === accountId) return previous
    if (previous || previousAccountId !== null || ownerMewlinkLinks(data, accountId).length) {
      throw new MewlinkAccessError(409, '이미 연결된 Mewlink 계정입니다.')
    }
    const link = { id: randomBytes(16).toString('hex'), identity, accountId, linkedAt: Date.now() }
    data.mewlinkIdentities[link.id] = link
    return link
  })
  accessChanges.emit('change')
  return link
}

/**
 * Registering this device proved both the local owner and the central account, so that account becomes the
 * owner's binding on its first verified sign-in. An existing binding is never replaced.
 */
export function adoptRegisteredMewlinkIdentity(value: MewlinkIdentity, registration: RemoteRegistration | null): void {
  const identity = parseMewlinkIdentity(value)
  if (!identity || !registration || identity.issuer !== registration.origin || identity.subject !== registration.owner) return
  const owner = registration.accounts[registration.owner]
  const current = readOwnerMewlinkState()
  if (!owner || current.owner?.email !== owner || current.links.length) return
  const adopted = mutateAccountDirectory(data => {
    if (activeOwnerId(data) !== owner || ownerMewlinkLinks(data, owner).length) return false
    const key = mewlinkIdentityKey(identity)
    if (Object.values(data.mewlinkIdentities).some(entry => mewlinkIdentityKey(entry.identity) === key)) return false
    const link = { id: randomBytes(16).toString('hex'), identity, accountId: owner, linkedAt: Date.now() }
    data.mewlinkIdentities[link.id] = link
    return true
  })
  if (adopted) accessChanges.emit('change')
}

export function unlinkMewlinkIdentity(id: string): void {
  mutateAccountDirectory(data => {
    const link = Object.hasOwn(data.mewlinkIdentities, id) && data.mewlinkIdentities[id]
    if (!link || activeOwnerId(data) !== link.accountId) throw new MewlinkAccessError(404, '연결된 Mewlink 계정을 찾을 수 없습니다')
    if (!data.passwordCredentials[link.accountId]?.hash && ownerMewlinkLinks(data, link.accountId).length === 1) {
      throw new MewlinkAccessError(409, '마지막 로그인 수단은 해제할 수 없습니다.')
    }
    delete data.mewlinkIdentities[id]
  })
  accessChanges.emit('change')
}
