import './config.ts'
import {
  activeOwnerId, generateTempPassword, getUser, hashPassword, isValidEmail, normalizeEmail,
  readAccountDirectory, recoverMissingOwner, selectInstallationOwner, updateOwner,
} from './auth.ts'
import { listMewlinkAccess, unlinkMewlinkIdentity } from './mewlink-identities.ts'
import { prepareFirstOwnerSetup } from './first-owner-setup.ts'

const [command, argument, ...extra] = process.argv.slice(2)
const usage = 'Usage: npm run users -- setup --json | list | reset <owner-email> | select-owner <existing-owner-id> | recover-owner [new-email] | unlink-mewlink <owner-link-id>'

try {
  if (extra.length) throw new Error(usage)
  switch (command) {
    case 'setup':
      if (argument !== '--json') throw new Error(usage)
      console.log(JSON.stringify(prepareFirstOwnerSetup(process.env.MEW_WORKSPACE)))
      break
    case 'select-owner':
      if (!argument) throw new Error(usage)
      selectInstallationOwner(argument)
      console.log('Installation owner selected.')
      break
    case 'recover-owner': {
      const { email, password } = recoverMissingOwner(argument)
      console.log(`소유자 이메일: ${email}`)
      console.log(`임시 비밀번호: ${password}`)
      break
    }
    case 'unlink-mewlink':
      if (!argument) throw new Error(usage)
      unlinkMewlinkIdentity(argument)
      console.log('Mewlink identity disconnected.')
      break
    case 'reset': {
      const email = normalizeEmail(argument), user = getUser(email)
      if (!isValidEmail(email) || !user?.hash) throw new Error('Select the installation owner’s password account.')
      const tempPassword = generateTempPassword()
      const next = { ...user, hash: hashPassword(tempPassword), mustChangePassword: true, passwordChangedAt: Math.max(Date.now(), user.passwordChangedAt + 1) }
      if (!updateOwner(email, user, next)) throw new Error('The account changed. Run reset again.')
      console.log(`재발급 완료: ${email} — 기존 비밀번호 세션은 모두 끊깁니다`)
      console.log(`임시 비밀번호: ${tempPassword}`)
      break
    }
    case 'list': {
      if (argument) throw new Error(usage)
      const directory = readAccountDirectory(), owner = activeOwnerId(directory)
      if (owner) {
        console.log(owner)
        const { links } = listMewlinkAccess()
        if (links.length > 1) {
          console.log('Keep one Mewlink identity. Remove other links with unlink-mewlink <owner-link-id>:')
          for (const link of links) console.log(link.id, JSON.stringify(link.identity))
        }
      } else {
        const owners = Object.values(directory.accounts).filter(account => account.role === 'owner')
        if (owners.length) {
          console.log('Choose one existing owner with select-owner:')
          for (const account of owners) console.log(account.id)
        } else console.log('No owner account.')
      }
      break
    }
    default:
      if (command) throw new Error(usage)
      console.log(usage)
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}
