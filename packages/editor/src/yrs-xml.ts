import type { Mark, Node, Schema } from '@tiptap/pm/model'
import type { YTransaction, YXmlElement, YXmlFragment, YXmlText } from 'ywasm'
import type { YrsDocument } from './yrs.ts'

type Parent = YXmlElement | YXmlFragment
type Branch = {
  xml: YXmlElement | YXmlText
  nodes: Node[]
  children: Branch[]
}
type Attributes = Record<string, unknown>
type Run = { insert: string; attributes?: Attributes }

function groups(parent: Node) {
  const result: Node[][] = []
  parent.forEach(node => {
    const last = result.at(-1)
    if (node.isText && last?.[0].isText) last.push(node)
    else result.push([node])
  })
  return result
}

function same(a: Node[], b: Node[]) {
  return a.length === b.length && a.every((node, i) => node.eq(b[i]))
}

function attributes(marks: readonly Mark[]) {
  return Object.fromEntries(marks.map(mark => [mark.type.name, mark.attrs]))
}

function read(parent: Parent, doc: YrsDocument, schema: Schema): Branch[] {
  const branches: Branch[] = []
  for (let xml = parent.firstChild(undefined); xml; xml = xml.nextSibling(undefined)) {
    if (xml instanceof doc.api.YXmlText) {
      const runs: Run[] = xml.toDelta(undefined, undefined, undefined, undefined)
      const nodes = runs.filter(run => typeof run.insert === 'string' && run.insert).map(run => {
        const marks = Object.entries(run.attributes ?? {}).flatMap(([key, attrs]) => {
          const type = schema.marks[key.split('--')[0]]
          return type ? [type.create(attrs as Attributes)] : []
        })
        return schema.text(run.insert, marks)
      })
      branches.push({ xml, nodes, children: [] })
    } else {
      const children = read(xml, doc, schema)
      const type = schema.nodes[xml.name(undefined)]
      if (!type) throw new Error('Unsupported shared node: ' + xml.name(undefined))
      const node = type.create(xml.attributes(undefined), children.flatMap(child => child.nodes))
      branches.push({ xml, nodes: [node], children })
    }
  }
  return branches
}

// Keep unchanged character IDs. Formats use Yrs attributes, including null
// to clear a mark, so formatting a selection never deletes its text.
function patchText(xml: YXmlText, previous: Node[], next: Node[], txn: YTransaction) {
  const before = previous.map(n => n.text).join('')
  const after = next.map(n => n.text).join('')
  let start = 0, end = before.length, limit = after.length
  while (start < end && before[start] === after[start]) start++
  if (start && /[\uDC00-\uDFFF]/.test(before[start])) start--
  while (end > start && limit > start && before[end - 1] === after[limit - 1]) { end--; limit-- }
  if (end < before.length && /[\uDC00-\uDFFF]/.test(before[end])) { end++; limit++ }
  if (end > start) xml.delete(start, end - start, txn)
  let pos = 0
  for (const node of next) {
    const from = Math.max(pos, start), to = Math.min(pos + node.nodeSize, limit)
    if (to > from) xml.insert(from, node.text!.slice(from - pos, to - pos), attributes(node.marks), txn)
    pos += node.nodeSize
  }
  if (!previous.length || ![...previous, ...next].some(n => n.marks.length)) return
  const current: Run[] = xml.toDelta(undefined, undefined, undefined, txn)
  let run = 0, offset = 0
  pos = 0
  for (const node of next) {
    const desired = attributes(node.marks)
    let remaining = node.nodeSize
    while (remaining > 0) {
      const actual = current[run].attributes ?? {}
      const length = Math.min(remaining, current[run].insert.length - offset)
      const diff: Attributes = {}
      for (const key of new Set([...Object.keys(actual), ...Object.keys(desired)])) {
        if (JSON.stringify(actual[key]) !== JSON.stringify(desired[key])) diff[key] = desired[key] ?? null
      }
      if (Object.keys(diff).length) xml.format(pos, length, diff, txn)
      pos += length
      remaining -= length
      offset += length
      if (offset === current[run].insert.length) { run++; offset = 0 }
    }
  }
}

function reconcile(doc: YrsDocument, parent: Parent, branches: Branch[], node: Node, txn: YTransaction) {
  const next = groups(node)
  let left = 0, right = branches.length, limit = next.length
  while (left < right && left < limit && same(branches[left].nodes, next[left])) left++
  while (right > left && limit > left && same(branches[right - 1].nodes, next[limit - 1])) { right--; limit-- }
  const overlap = Math.min(right, limit)
  if (right > overlap) {
    parent.delete(overlap, right - overlap, txn)
    release(branches.splice(overlap, right - overlap))
  }
  for (let i = left; i < limit; i++) {
    const nodes = next[i], first = nodes[0]
    let branch = i < overlap ? branches[i] : undefined
    if (branch && same(branch.nodes, nodes)) continue
    if (branch && branch.nodes[0]?.type !== first.type) {
      parent.delete(i, 1, txn)
      release(branches.splice(i, 1))
      branch = undefined
    }
    if (!branch) {
      const xml = first.isText ? new doc.api.YXmlText('', {}) : new doc.api.YXmlElement(first.type.name, {}, [])
      parent.insert(i, xml, txn)
      branch = { xml, children: [], nodes: [] }
      branches.splice(i, 0, branch)
    }
    const xml = branch.xml
    if (xml instanceof doc.api.YXmlText) patchText(xml, branch.nodes, nodes, txn)
    else {
      const before = branch.nodes[0]?.attrs ?? {}
      for (const key of Object.keys(first.attrs)) {
        const value = first.attrs[key]
        if (before[key] === value || JSON.stringify(before[key]) === JSON.stringify(value)) continue
        if (value != null) xml.setAttribute(key, value, txn)
        else if (before[key] != null) xml.removeAttribute(key, txn)
      }
      reconcile(doc, xml, branch.children, first, txn)
    }
    branch.nodes = nodes
  }
}

function release(branches: Branch[]) {
  for (const branch of branches) {
    release(branch.children)
    branch.xml.free()
  }
}

export class XmlBinding {
  readonly root: YXmlFragment
  private doc: YrsDocument
  private branches: Branch[] = []
  private dirty = new Set<number>()
  private structural = true
  private observe = (events: { path(): number[] }[]) => {
    for (const event of events) {
      const [index] = event.path()
      if (index == null) this.structural = true
      else this.dirty.add(index)
    }
  }

  constructor(doc: YrsDocument) {
    this.doc = doc
    this.root = doc.getXmlFragment('default')
    this.root.observeDeep(this.observe)
  }

  read(schema: Schema) {
    if (this.structural || this.root.length(undefined) !== this.branches.length) {
      release(this.branches)
      this.branches = read(this.root, this.doc, schema)
    } else {
      // Nested edits leave all other top-level XML handles and PM nodes valid.
      for (const index of this.dirty) {
        const branch = this.branches[index]
        if (!branch || !(branch.xml instanceof this.doc.api.YXmlElement)) continue
        release(branch.children)
        branch.children = read(branch.xml, this.doc, schema)
        branch.nodes = [branch.nodes[0].type.create(branch.xml.attributes(undefined), branch.children.flatMap(child => child.nodes))]
      }
    }
    this.structural = false
    this.dirty.clear()
    return schema.topNodeType.createAndFill(null, this.branches.flatMap(branch => branch.nodes))
  }
  write(node: Node) {
    this.doc.edit(this, txn => reconcile(this.doc, this.root, this.branches, node, txn))
    this.structural = false
    this.dirty.clear()
  }
  // A relative index only identifies an offset within its own text. Carry
  // the branch ID as well so moving blocks does not move a peer's caret.
  position(pos: number) {
    const search = (branches: Branch[], start: number): unknown => {
      for (const branch of branches) {
        const end = start + branch.nodes.reduce((sum, n) => sum + n.nodeSize, 0)
        if (pos >= start && pos <= end) {
          if (branch.xml instanceof this.doc.api.YXmlText) {
            return { id: branch.xml.id, relative: this.doc.api.createRelativePositionFromTypeIndex(branch.xml, pos - start, 0, undefined), pos }
          }
          if (branch.children.length) return search(branch.children, start + 1)
          return { id: branch.xml.id, pos }
        }
        start = end
      }
      return { pos }
    }
    return search(this.branches, 0)
  }
  resolve(anchor: { id?: unknown; relative?: unknown; pos?: number }) {
    let start = 0
    const find = (branches: Branch[]): number | undefined => {
      for (const branch of branches) {
        if (JSON.stringify(branch.xml.id) === JSON.stringify(anchor.id)) {
          if (!anchor.relative) return start + 1
          const offset = this.doc.resolve(anchor.relative)
          return offset == null ? undefined : start + offset
        }
        if (branch.children.length) {
          start++
          const result = find(branch.children)
          if (result != null) return result
          start++
        } else start += branch.nodes.reduce((sum, n) => sum + n.nodeSize, 0)
      }
    }
    return anchor.id ? find(this.branches) : anchor.pos
  }
  destroy() {
    release(this.branches)
    this.root.unobserveDeep(this.observe)
    this.root.free()
  }
}
