import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const repo = path.resolve(import.meta.dirname, '..')

function sourceFiles(dir: string, ext: RegExp): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sourceFiles(file, ext)
    return ext.test(entry.name) && !entry.name.includes('.test.') ? [file] : []
  })
}

test('text fields show focus with the caret only', () => {
  const css = fs.readFileSync(path.join(repo, 'src/index.css'), 'utf8')
  assert.match(css, /textarea, \[contenteditable\]:not\(\[contenteditable="false"\]\)\):focus \{\s*outline: none;\s*box-shadow: none;/)

  const roots = ['src', 'packages/ui/src'].map(dir => path.join(repo, dir))
  const offenders = roots.flatMap(root => sourceFiles(root, /\.(tsx|css)$/)).flatMap(file => {
    const text = fs.readFileSync(file, 'utf8')
    const hits = [
      ...text.matchAll(/focus(?:-visible|-within)?:border-[\w/-]+/g),
      ...text.matchAll(/[^{}\n]*(?:input|textarea)[^{,]*:focus(?:-visible|-within)?[^{]*\{[^}]*(?:outline:\s*\d|border-color)/g),
      ...text.matchAll(/comment-input-shell:focus-within/g),
    ]
    // Checkbox, radio, and file inputs keep their keyboard focus outline.
    return hits.filter(hit => !/checkbox|radio|file|:not\(input\)|task-filter-completed/.test(hit[0]))
      .map(hit => `${path.relative(repo, file)}: ${hit[0]}`)
  })
  assert.deepEqual(offenders, [])
})
