import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

function checkServerProcess(pid) {
  try {
    process.kill(pid, 0)
  } catch (error) {
    if (error.code === 'ESRCH') throw new Error(`Mew server process ${pid} exited before HTTP startup completed.`)
    throw error
  }
}

export async function waitForTermuxHttp(baseUrl, pid, timeout = 30_000) {
  if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error('Invalid Mew process ID.')
  const url = new URL('/api/auth/me', baseUrl)
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    checkServerProcess(pid)
    let ready = false
    try {
      const response = await fetch(url, {
        redirect: 'error',
        signal: AbortSignal.timeout(Math.min(1000, Math.max(1, deadline - Date.now()))),
      })
      if (response.ok) {
        const status = await response.json()
        ready = typeof status.authenticated === 'boolean' && typeof status.setupRequired === 'boolean'
      } else {
        await response.body?.cancel()
      }
    } catch {
      // The server can be running before its HTTP listener is ready.
    }
    if (ready) {
      checkServerProcess(pid)
      return
    }
    await delay(200)
  }
  checkServerProcess(pid)
  throw new Error(`Mew authentication endpoint ${url} did not become ready within ${timeout / 1000} seconds.`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await waitForTermuxHttp(process.argv[2], Number(process.argv[3]))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
