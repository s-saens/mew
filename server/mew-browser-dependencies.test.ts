import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import test from 'node:test'

test('host setup and startup do not install or require a browser', async () => {
  for (const path of ['../mew', '../apps/cli/bin/mew.mjs', '../apps/cli/src/launcher.mjs', '../apps/windows-installer/bootstrap-linux.sh']) {
    const script = await fs.readFile(new URL(path, import.meta.url), 'utf8')
    assert.doesNotMatch(script, /prepare_source_browsers|prepareBrowserDependencies|browsers:(?:check|install)|playwright-core|xvfb/i, path)
  }
})
