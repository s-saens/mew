import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  parseMewlinkIdentity, type MewlinkIdentity,
} from '../shared/mewlink-identity.ts'

const identity: MewlinkIdentity = {
  issuer: 'https://mew.example.test', subject: 'central_account_subject_1',
  displayName: 'OAuth Member', provider: 'google', username: 'oauth-member',
}

test('identity proof has a strict issuer/subject namespace and bounded public fields', () => {
  assert.deepEqual(parseMewlinkIdentity(identity, identity.issuer), identity)
  for (const invalid of [
    { ...identity, issuer: 'http://mew.example.test' },
    { ...identity, issuer: 'https://mew.example.test/' },
    { ...identity, issuer: 'https://user@mew.example.test' },
    { ...identity, subject: 'short' },
    { ...identity, subject: 'a'.repeat(65) },
    { ...identity, provider: 'unknown' },
    { ...identity, displayName: 'name\n' },
    { ...identity, username: undefined },
  ]) assert.equal(parseMewlinkIdentity(invalid), null)
  assert.equal(parseMewlinkIdentity(identity, 'https://other.example.test'), null)
})

test('only the unambiguous owner binding can authorize a remote session', async t => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-identity-test-'))
  process.env.MEW_DATA_DIR = temporary
  t.after(() => fs.rmSync(temporary, { recursive: true, force: true }))
  const auth = await import('./auth.ts')
  const links = await import('./mewlink-identities.ts')
  const owner = 'owner@example.test', member = 'member@example.test'
  const record = { hash: 'fixture', role: 'owner', mustChangePassword: false, passwordChangedAt: 0, createdAt: 1 }
  const file = path.join(temporary, 'users.json')
  fs.writeFileSync(file, JSON.stringify({ version: 1, users: { [owner]: record, [member]: { ...record, role: 'member' } } }))
  const other = { ...identity, subject: identity.subject + '_other' }
  const link = links.linkMewlinkToAccount(identity, owner, null)
  assert.equal(links.resolveMewlinkSession(identity)?.email, owner)
  assert.equal(links.resolveMewlinkSession(other), null)
  assert.throws(() => links.linkMewlinkToAccount(other, member, null), { status: 403 })
  assert.throws(() => links.linkMewlinkToAccount(other, owner, null), { status: 409 })
  const key = 'a'.repeat(43)
  const trusted = auth.createTrustedDeviceSession(links.resolveMewlinkSession(identity)!, key, 'Browser')
  auth.mutateAccountDirectory(data => {
    data.mewlinkIdentities.archived = { ...link, id: 'archived', accountId: member, identity: { ...identity, subject: identity.subject + '_member' } }
    data.mewlinkIdentities.second = { ...link, id: 'second', identity: other }
  })
  assert.equal(links.resolveMewlinkSession(identity), null)
  assert.equal(links.resolveMewlinkSession(other), null)
  assert.equal(auth.getSession(trusted, key), null)
  assert.deepEqual(links.listMewlinkAccess().links.map(x => x.id).sort(), [link.id, 'second'].sort())
  assert.throws(() => links.unlinkMewlinkIdentity('archived'), { status: 404 })
  links.unlinkMewlinkIdentity('second')
  assert.equal(links.resolveMewlinkSession(identity)?.credentialId, link.id)
  assert.equal(auth.getSession(trusted, key), null)
  links.unlinkMewlinkIdentity(link.id)
  assert.equal(links.getMewlinkAccessStatus(identity).state, 'unlinked')
  const oldDirectory = fs.readFileSync(file, 'utf8')
  fs.writeFileSync(file, '{invalid-json')
  assert.throws(() => links.linkMewlinkToAccount(identity, owner, null))
  assert.equal(fs.readFileSync(file, 'utf8'), '{invalid-json')
  fs.writeFileSync(file, oldDirectory)
  assert.ok(auth.readAccountDirectory().accounts[member])
})
