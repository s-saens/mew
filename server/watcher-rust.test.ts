import './test-isolated-data.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

process.env.MEW_WATCHER_RUST = '1'

const { resetTreeWatchers, treeWatcherBackend, watchProjectTree } = await import('./watcher.ts')
const { readyFileCatalog, fileCatalogStatus } = await import('./fileCatalog.ts')
const { WORKSPACE_PROJECT, WORKSPACE_ROOT, setWorkspaceRoot } = await import('./paths.ts')

async function waitFor(label: string, ok: () => boolean, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (ok()) return
    await new Promise((r) => setTimeout(r, 25))
  }
  assert.fail(`Timeout: ${label}`)
}

test('Rust fs-watcher tracks file creation/deletion/subdirs while ignoring excluded subtrees', async () => {
  assert.equal(treeWatcherBackend(), 'rust')
  const original = WORKSPACE_ROOT
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-watch-rust-'))
  fs.mkdirSync(path.join(root, 'src'), { recursive: true })
  fs.mkdirSync(path.join(root, 'node_modules/pkg'), { recursive: true })
  fs.mkdirSync(path.join(root, 'build/out'), { recursive: true })

  try {
    setWorkspaceRoot(root)
    watchProjectTree(WORKSPACE_PROJECT)
    const initial = await readyFileCatalog(WORKSPACE_PROJECT)
    const v0 = initial.version
    // Allow native watcher ready handshake to register inotify watches.
    await new Promise((r) => setTimeout(r, 150))

    // Excluded directories must not trigger catalog refreshes.
    fs.writeFileSync(path.join(root, 'node_modules/pkg/ignored.js'), 'ignored')
    fs.writeFileSync(path.join(root, 'build/out/ignored.bin'), 'ignored')
    await new Promise((r) => setTimeout(r, 500))
    assert.equal(fileCatalogStatus(WORKSPACE_PROJECT).version, v0)

    // Allowed file creation updates the catalog.
    fs.writeFileSync(path.join(root, 'src/hello.ts'), 'export const x = 1\n')
    await waitFor('src/hello.ts enters file catalog', () => {
      return fileCatalogStatus(WORKSPACE_PROJECT).version > v0
    })
    const snap1 = await readyFileCatalog(WORKSPACE_PROJECT)
    assert.ok(snap1.files.some((f) => f.path === 'src/hello.ts'))

    // New subdirectory created dynamically gets watched by Rust and reports nested files.
    const v1 = snap1.version
    fs.mkdirSync(path.join(root, 'src/nested'))
    await waitFor('src/nested triggers version bump', () => fileCatalogStatus(WORKSPACE_PROJECT).version > v1)
    const v2 = fileCatalogStatus(WORKSPACE_PROJECT).version
    fs.writeFileSync(path.join(root, 'src/nested/deep.md'), '# Deep\n')
    await waitFor('src/nested/deep.md enters catalog', () => fileCatalogStatus(WORKSPACE_PROJECT).version > v2)
    const snap2 = await readyFileCatalog(WORKSPACE_PROJECT)
    assert.ok(snap2.files.some((f) => f.path === 'src/nested/deep.md'))
  } finally {
    resetTreeWatchers()
    setWorkspaceRoot(original)
    fs.rmSync(root, { recursive: true, force: true })
  }
})
