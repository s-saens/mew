import fs from 'node:fs'
import path from 'node:path'

export function runtimeNpmPackageRoot(prefix: string, platform = process.platform): string {
  return path.join(prefix, ...(platform === 'win32' ? [] : ['lib']), 'node_modules')
}

function inside(parent: string, child: string): boolean {
  const relative = path.relative(parent, child)
  return !!relative && !relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative)
}

function shimEntry(shim: string): string | undefined {
  // npm writes cmd, PowerShell and sh launchers next to each other on Windows.
  const text = fs.readFileSync(shim, 'utf8')
  const match = text.match(/"%(?:~dp0|dp0%)\\([^"]+)"\s+%\*/i)
    ?? text.match(/"\$basedir\/([^"]+)"\s+(?:\$args|"\$@")/)
  return match ? path.resolve(path.dirname(shim), match[1].replaceAll('\\', '/')) : undefined
}

/** Check the manifest and every existing launcher npm would remove in this prefix. */
export function ownsNpmRuntime(prefix: string, pkg: string, selected?: string, platform = process.platform): boolean {
  try {
    const windows = platform === 'win32'
    const directory = path.join(runtimeNpmPackageRoot(prefix, platform), pkg)
    const manifest = path.join(directory, 'package.json')
    const realPrefix = fs.realpathSync(prefix)
    const expectedDirectory = path.join(runtimeNpmPackageRoot(realPrefix, platform), pkg)
    if (path.relative(path.join(expectedDirectory, 'package.json'), fs.realpathSync(manifest)) !== '') return false
    const metadata = JSON.parse(fs.readFileSync(manifest, 'utf8'))
    if (metadata?.name !== pkg || !metadata.bin) return false
    const bin = metadata.bin
    const entries = typeof bin === 'string' ? { [path.basename(pkg)]: bin } : bin
    const binDir = windows ? prefix : path.join(prefix, 'bin')
    const realBin = windows ? realPrefix : path.join(realPrefix, 'bin')
    if (fs.existsSync(binDir) && path.relative(realBin, fs.realpathSync(binDir)) !== '') return false
    const selectedReal = selected ? fs.realpathSync(selected) : undefined
    let matched = false
    for (const [alias, entry] of Object.entries(entries)) {
      if (typeof entry !== 'string' || path.basename(alias) !== alias || alias === '.' || alias === '..') return false
      const target = path.resolve(directory, entry)
      if (!inside(directory, target) || !inside(expectedDirectory, fs.realpathSync(target))) return false
      for (const suffix of windows ? ['', '.cmd', '.ps1'] : ['']) {
        const launcher = path.join(binDir, alias + suffix)
        const state = fs.lstatSync(launcher, { throwIfNoEntry: false })
        if (!state) continue
        const actual = windows && state.isFile() && state.size < 64 * 1024 ? shimEntry(launcher)
          : state.isSymbolicLink() ? fs.realpathSync(launcher) : undefined
        if (!actual || path.relative(fs.realpathSync(actual), fs.realpathSync(target)) !== '') return false
        if (selectedReal && path.relative(fs.realpathSync(launcher), selectedReal) === '') matched = true
      }
    }
    return selected ? matched : Object.keys(entries).length > 0
  } catch (error) {
    if (error instanceof SyntaxError || ['ENOENT', 'ENOTDIR', 'ELOOP'].includes((error as NodeJS.ErrnoException).code ?? '')) return false
    throw error
  }
}

/** A PATH alias can point through another npm prefix's bin directory. */
export function externalNpmPackage(executable: string, packages: string[]): { prefix: string; name: string } | undefined {
  const windows = process.platform === 'win32'
  const directory = path.dirname(path.resolve(executable))
  const prefixes = new Set([windows ? directory : path.dirname(directory)])
  const real = fs.realpathSync(executable)
  if (windows) prefixes.add(path.dirname(real))
  else {
    for (let dir = path.dirname(real); dir !== path.dirname(dir); dir = path.dirname(dir)) {
      const parent = path.dirname(dir)
      if (path.basename(dir) === 'node_modules' && path.basename(parent) === 'lib') {
        prefixes.add(path.dirname(parent))
        break
      }
    }
  }
  for (const prefix of prefixes) {
    const name = packages.find(pkg => ownsNpmRuntime(prefix, pkg, executable))
    if (name) return { prefix, name }
  }
}
