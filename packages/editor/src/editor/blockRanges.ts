import { Fragment, Schema, type Node as PMNode } from '@tiptap/pm/model'
import { EditorState } from '@tiptap/pm/state'
import { EditorView, type NodeViewConstructor } from '@tiptap/pm/view'

type Block = { index: number; node: PMNode; top: number; pos: number; height: number; before: number; after: number }
type Window = { blocks: Block[]; visible: Set<number>; byPosition: Map<number, Block> }
type Child = { node?: PMNode; size: number; destroy(): void }
type Root = { children: Child[]; node: PMNode; parent?: unknown; updateChildren(view: EditorView, pos: number): void }
type Projection = (view: EditorView) => Window | undefined
const projections = new WeakMap<NodeViewConstructor, Projection>()
const name = 'mewBlockRange'
const schema = new Schema({ nodes: { doc: { content: name + '*' }, text: {}, [name]: {
  atom: true, attrs: { from: {}, to: {}, size: {} },
} } })
let installed: boolean | undefined

// Only the root view descriptor sees this fragment, and only during child
// reconciliation. Its offsets match the real document exactly. The model,
// selection, clipboard, transactions and collaborative XML never contain gaps.
function project(doc: PMNode, blocks: Block[], displayed: Block[]) {
  const nodes: PMNode[] = []
  let gap = 0
  function flush(end: number) {
    if (gap >= end) return
    const first = blocks[gap], last = blocks[end - 1]
    const size = last.pos + last.node.nodeSize - first.pos
    const node = schema.nodes[name].create({ from: gap, to: end, size })
    Object.defineProperty(node, 'nodeSize', { value: size })
    nodes.push(node)
  }
  for (const block of displayed) {
    flush(block.index)
    nodes.push(block.node)
    gap = block.index + 1
  }
  flush(blocks.length)
  const fragment = Fragment.fromArray(nodes)
  return fragment.size === doc.content.size ? doc.copy(fragment) : doc
}

// ProseMirror exposes node views but no public API for replacing a range.
// Probe the installed implementation once. Unknown versions retain ordinary
// per-block placeholders. Only views with our registered factory opt in.
function install() {
  if (installed !== undefined) return installed
  const probe = new EditorView(null, { state: EditorState.create({ schema }) })
  try {
    const root = (probe as unknown as { docView?: Root }).docView
    if (!root || typeof root.updateChildren !== 'function') return installed = false
    const proto: Root = Object.getPrototypeOf(root)
    const original = proto.updateChildren
    if (typeof original !== 'function') return installed = false
    proto.updateChildren = function (view, pos) {
      const doc = this.node
      if (this.parent || pos !== 0 || doc !== view.state.doc) return original.call(this, view, pos)
      const factory = view.props.nodeViews?.[name]
      const window = factory && projections.get(factory)?.(view)
      if (!window || window.blocks.length !== doc.childCount) return original.call(this, view, pos)
      // PM looks ahead only five siblings. Retire hidden descriptors first so
      // a long jump cannot remount a focused input or a composing node.
      const displayed = Array.from(window.visible, position => window.byPosition.get(position)!)
        .sort((a, b) => a.index - b.index)
      const live = new Set(displayed.map(block => block.node))
      let offset = 0
      const retained: Child[] = []
      for (const child of this.children) {
        const block = child.node
        if (block && block.type.name !== name && !window.visible.has(offset)
          && !live.has(block)) child.destroy()
        else retained.push(child)
        offset += child.size
      }
      this.children = retained
      this.node = project(doc, window.blocks, displayed)
      try { original.call(this, view, pos) } finally { this.node = doc }
    }
    return installed = true
  } finally { probe.destroy() }
}

export class BlockRanges {
  private mounted = new Map<HTMLElement, PMNode>()

  private size(dom: HTMLElement, node: PMNode, blocks: Block[]) {
    const first = blocks[node.attrs.from], last = blocks[node.attrs.to - 1]
    if (!first || !last) return
    dom.style.height = (last.top + last.height - first.top) + 'px'
    dom.style.marginBlock = first.before + 'px ' + last.after + 'px'
  }

  resize(blocks: Block[]) {
    for (const [dom, node] of this.mounted) this.size(dom, node, blocks)
  }

  register(views: Record<string, NodeViewConstructor>, getWindow: Projection) {
    if (!install()) return
    const factory: NodeViewConstructor = (node, view) => {
      const dom = view.dom.ownerDocument.createElement('div')
      dom.className = 'mew-virtual-block'
      dom.dataset.mewVirtualHidden = 'true'
      dom.dataset.mewBlockCount = String(node.attrs.to - node.attrs.from)
      dom.setAttribute('aria-hidden', 'true')
      dom.contentEditable = 'false'
      this.mounted.set(dom, node)
      this.size(dom, node, getWindow(view)!.blocks)
      return { dom, update: () => false, ignoreMutation: mutation => mutation.type !== 'selection',
        destroy: () => { this.mounted.delete(dom) } }
    }
    projections.set(factory, getWindow)
    views[name] = factory
  }
}
