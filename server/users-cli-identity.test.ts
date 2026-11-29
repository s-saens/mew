import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

test('local CLI selects a single legacy owner and preserves archived accounts and credentials', { timeout: 30_000 }, async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-users-cli-'))
  process.env.MEW_DATA_DIR = directory
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }))
  const auth = await import('./auth.ts')
  const { prepareFirstOwnerSetup } = await import('./first-owner-setup.ts')
  const file = path.join(directory, 'users.json')
  const run = (...args: string[]) => spawnSync(process.execPath, ['server/usersCli.ts', ...args], {
    env: { ...process.env, MEW_DATA_DIR: directory }, encoding: 'utf8', timeout: 10_000,
  })
  const owner = 'owner@example.test', other = 'other@example.test', member = 'member@example.test'
  const password = 'original-owner-password', record = { role: 'owner' as const, hash: auth.hashPassword(password), createdAt: 1, passwordChangedAt: 0, mustChangePassword: false }
  const users = { [owner]: record, [other]: record, [member]: { ...record, role: 'manager' } }
  fs.writeFileSync(file, JSON.stringify({ version: 1, users }))
  const previous = fs.readFileSync(file, 'utf8')
  assert.deepEqual(auth.listUsers(), [])
  assert.deepEqual(prepareFirstOwnerSetup(), { setupRequired: false })
  assert.throws(() => auth.createInitialOwner('intruder@example.test', { ...record, role: 'owner' }))
  for (const candidate of [owner, other, member]) assert.equal(auth.getUser(candidate), null)
  const { ensureCliOwner } = await import('./cli-host.ts')
  await assert.rejects(ensureCliOwner(auth, {
    send() { assert.fail('ambiguous stores cannot issue a credential') },
    onMessage() { assert.fail('explicit owner email requires no prompt') },
  }, owner), /Owner setup is closed/)
  const candidates = run('list')
  assert.equal(candidates.status, 0)
  assert.ok(candidates.stdout.includes(owner) && candidates.stdout.includes(other))
  assert.ok(!candidates.stdout.includes(member) && !candidates.stdout.includes(record.hash))
  for (const args of [['add', 'new@example.test', 'owner'], ['role', member, 'owner'], ['remove', owner], ['select-owner', member], ['recover-owner', 'new@example.test']]) {
    assert.equal(run(...args).status, 1)
    assert.equal(fs.readFileSync(file, 'utf8'), previous)
  }
  const ownerToken = auth.createSession(owner, record), otherToken = auth.createSession(other, record), memberToken = auth.createSession(member, { ...record, role: 'manager' })
  const unverified = auth.createSession(owner)

  assert.equal(run('select-owner', owner.toUpperCase()).status, 0)
  assert.deepEqual(auth.listUsers().map(account => account.email), [owner])
  assert.equal(auth.getSession(ownerToken)?.email, owner)
  assert.equal(auth.getSession(unverified), null)
  assert.equal(auth.getSession(otherToken), null)
  assert.equal(auth.getSession(memberToken), null)
  assert.equal(auth.getUser(owner)?.hash, record.hash)
  assert.equal(auth.getUser(other), null)
  assert.equal(auth.readAccountDirectory().passwordCredentials[other].hash, record.hash)
  assert.equal(auth.readAccountDirectory().accounts[member].role, 'manager')
  assert.equal(run('select-owner', other).status, 1)
  assert.equal(run('reset', other).status, 1)
  const stale = auth.getUser(owner)!
  const result = run('reset', owner)
  assert.equal(result.status, 0)
  const generated = result.stdout.match(/임시 비밀번호: (\S+)/)?.[1]
  assert.ok(generated && auth.verifyPassword(generated, auth.getUser(owner)!.hash))
  assert.equal(auth.getSession(ownerToken), null)
  assert.equal(auth.getSession(auth.createSession(owner, stale)), null, 'a password verified before CLI reset cannot create a working session afterward')
  assert.equal(auth.updateOwner(owner, stale, { ...stale, displayName: 'Late edit' }), false)
  assert.ok(auth.verifyPassword(generated, auth.getUser(owner)!.hash))
  assert.equal(auth.readAccountDirectory().passwordCredentials[member].hash, record.hash)

  fs.writeFileSync(file, JSON.stringify({ version: 1, users: { [owner]: record } }))
  assert.equal(run('select-owner', owner).status, 0)
  assert.equal(auth.readAccountDirectory().ownerId, undefined, 'an existing sole owner keeps its legacy data claim')

  fs.writeFileSync(file, JSON.stringify({ version: 1, users: { [member]: { ...record, role: undefined } } }))
  assert.equal(auth.getUser(member), null)
  assert.deepEqual(prepareFirstOwnerSetup(), { setupRequired: false })
  assert.equal(run('recover-owner', member).status, 1)
  assert.equal(run('recover-owner', owner).status, 0)
  assert.equal(auth.getUser(owner)?.mustChangePassword, true)
  assert.equal(auth.readAccountDirectory().accounts[member].role, 'member')
  assert.equal(auth.readAccountDirectory().passwordCredentials[member].hash, record.hash)
  assert.equal(run('recover-owner', other).status, 1)

  fs.unlinkSync(file)
  assert.deepEqual(prepareFirstOwnerSetup(), { setupRequired: false })
  assert.equal(run('recover-owner', member).status, 1)
  const recovered = run('recover-owner')
  assert.equal(recovered.status, 0)
  const [active] = auth.listUsers()
  assert.match(active.email, /^recovery-[a-f0-9-]+@mew\.invalid$/)
  assert.equal(active.record.mustChangePassword, true)
  assert.equal(recovered.stdout.includes(active.email), true)
  assert.equal(auth.getSession(ownerToken), null)

  const identity = { issuer: 'https://mew.example.test', subject: 'central_recovery_owner_1', displayName: 'Owner', provider: 'email' as const, username: null }
  auth.mutateAccountDirectory(data => {
    delete data.passwordCredentials[active.email]
    for (const suffix of ['first', 'second']) data.mewlinkIdentities[suffix] = {
      id: suffix, accountId: active.email, linkedAt: 1, identity: { ...identity, subject: identity.subject + suffix },
    }
  })
  assert.match(run('list').stdout, /first/)
  assert.match(run('list').stdout, /second/)
  assert.equal(run('unlink-mewlink', 'first').status, 0)
  assert.equal(run('unlink-mewlink', 'second').status, 1)
  const { resolveMewlinkSession } = await import('./mewlink-identities.ts')
  assert.equal(resolveMewlinkSession({ ...identity, subject: identity.subject + 'second' })?.email, active.email)

})
