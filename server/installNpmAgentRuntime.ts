import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  LEGACY_OPENCODE_NPM_PACKAGE, npmRuntimeInstallerProvides, connectorInstallSpec,
  NPM_CONNECTORS, NPM_RUNTIME_PACKAGES, RUNTIMES, findRuntimeExecutable, isNpmAgentRuntime,
  runtimeInstallationCommand, runtimeNodePath, runtimeNpmBin, runtimeNpmPackageRoot, runtimeNpmPrefix, type NpmAgentRuntime, type SpawnSpec,
} from './agentRuntimes.ts'
import { npmGlobalPackageSpec, openClawInstallSpec, runNpmInstaller } from './installOpenClaw.ts'
import { DATA_DIR } from './dataDir.ts'
import { windowsEnvironment } from './platform/windows/process.ts'

function npmEnvironment(): NodeJS.ProcessEnv {
  const env = { ...process.env, PATH: runtimeNodePath() }
  return process.platform === 'win32' ? windowsEnvironment(env) : env
}

export function connectorInstallSteps(id: 'claude' | 'codex'): { connector?: SpawnSpec; host: boolean } {
  const runtime = RUNTIMES[id]
  const hostCommand = runtime.requiredCommand?.()
  const host = !!hostCommand && !findRuntimeExecutable(id, hostCommand)
  if (hostCommand && host && !npmRuntimeInstallerProvides(id, hostCommand, 'required')) {
    throw new Error(`설정된 ${runtime.label} CLI를 실행할 수 없습니다. 실행 파일 경로와 환경 변수를 확인하세요.`)
  }
  const command = runtimeInstallationCommand(id)
  if (findRuntimeExecutable(id, command)) return { host }
  if (!npmRuntimeInstallerProvides(id, command)) {
    throw new Error(`설정된 ${runtime.label} 연결 프로그램을 실행할 수 없습니다. 실행 파일 경로를 확인하세요.`)
  }
  return { connector: connectorInstallSpec(id), host }
}

async function prepareManagedPrefix(id: NpmAgentRuntime, names: string[]) {
  const prefix = runtimeNpmPrefix(id)
  await fs.mkdir(DATA_DIR, { recursive: true, mode: 0o700 })
  const packageRoot = runtimeNpmPackageRoot(prefix)
  const parents = names.map(name => path.dirname(path.join(packageRoot, name)))
  for (const target of new Set([runtimeNpmBin(id), ...parents])) {
    let directory = DATA_DIR
    for (const segment of path.relative(DATA_DIR, target).split(path.sep)) {
      directory = path.join(directory, segment)
      await fs.mkdir(directory, { recursive: true, mode: 0o700 })
      if (!(await fs.lstat(directory)).isDirectory()) throw new Error('런타임 npm 설치 경로가 다른 디렉터리를 가리킵니다.')
    }
  }
}

export async function installNpmAgentRuntime(id: NpmAgentRuntime, suppliedPrefix?: string, suppliedPackage?: string) {
  const prefix = suppliedPrefix ?? runtimeNpmPrefix(id)
  const packageName = suppliedPackage ?? NPM_RUNTIME_PACKAGES[id]
  if (!path.isAbsolute(prefix)) throw new Error('npm 전역 설치 경로를 확인할 수 없습니다.')
  const isConnectorPackage = (id === 'claude' || id === 'codex') && packageName === NPM_CONNECTORS[id].name
  if (!isConnectorPackage && packageName !== NPM_RUNTIME_PACKAGES[id] && !(id === 'opencode' && packageName === LEGACY_OPENCODE_NPM_PACKAGE)) {
    throw new Error('등록되지 않은 에이전트 패키지입니다.')
  }
  if (id === 'kimi') {
    const [major, minor] = process.versions.node.split('.').map(Number)
    if (major < 22 || (major === 22 && minor < 19)) {
      throw new Error('Kimi Code 설치에는 Node.js 22.19.0 이상이 필요합니다. Mew가 사용하는 Node 버전을 확인하세요.')
    }
  }

  const label = RUNTIMES[id].label
  const env = npmEnvironment()
  if (isConnectorPackage) {
    if (path.relative(prefix, runtimeNpmPrefix(id)) !== '') throw new Error('ACP 설치 경로가 올바르지 않습니다.')
    await prepareManagedPrefix(id, [packageName])
    const spec = { ...connectorInstallSpec(id), env }
    console.log(`${label} ACP 연결 프로그램 설치 중…`)
    await runNpmInstaller(spec, `${label} ACP 연결 프로그램`)
    return
  }

  if (suppliedPrefix === undefined) {
    const steps = id === 'codex' || id === 'claude' ? connectorInstallSteps(id) : undefined
    if (steps && !steps.connector && !steps.host) return
    const packages = [packageName]
    if (id === 'claude' || id === 'codex') packages.push(NPM_CONNECTORS[id].name)
    await prepareManagedPrefix(id, packages)
    if (steps?.connector) await runNpmInstaller({ ...steps.connector, env }, label + ' 연결 프로그램')
    if (steps && !steps.host) return
  }

  const spec = id === 'openclaw'
    ? await openClawInstallSpec({ prefix, env })
    : await npmGlobalPackageSpec(packageName, prefix, env)
  console.log(`${label} 설치 중…`)
  await runNpmInstaller(spec, label)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , id, prefix, packageName] = process.argv
  if (!id || !isNpmAgentRuntime(id)) {
    console.error('알 수 없는 npm 에이전트 런타임입니다')
    process.exitCode = 1
  } else {
    installNpmAgentRuntime(id, prefix, packageName).catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error))
      process.exitCode = 1
    })
  }
}
