// Routes Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z and Ctrl/Cmd+Y to the database view the user is working in.
// A view becomes the target on pointer or focus inside it and stays so through its menus and dialogs
// (portals outside the view), until the user moves to another editable area such as document text.
// A cell input with typing not yet committed keeps the browser's own text undo.
type UndoTarget = { surface: HTMLElement; undo: () => void; redo: () => void }

let active: UndoTarget | null = null
const dirty = new WeakSet<EventTarget>()
const installed = new WeakSet<Window>()

function editable(target: EventTarget | null): boolean {
  return target instanceof Element && !!target.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]')
}

function leave(event: Event) {
  if (active && !active.surface.contains(event.target as Node) && editable(event.target)) active = null
}

function keydown(event: KeyboardEvent) {
  if (!active || event.altKey || event.isComposing || !(event.ctrlKey || event.metaKey)) return
  if (!active.surface.isConnected) { active = null; return }
  const key = event.key.toLowerCase()
  const redo = key === 'y' && !event.shiftKey || key === 'z' && event.shiftKey
  if (!redo && key !== 'z') return
  const inside = active.surface.contains(event.target as Node)
  if (inside ? dirty.has(event.target!) : editable(event.target)) return
  event.preventDefault()
  event.stopPropagation()
  if (redo) active.redo()
  else active.undo()
}

/** Make this view the undo target; listeners are installed once per window. */
export function activateDatabaseUndo(target: UndoTarget) {
  active = target
  const win = target.surface.ownerDocument.defaultView
  if (!win || installed.has(win)) return
  installed.add(win)
  win.addEventListener('keydown', keydown, true)
  win.addEventListener('pointerdown', leave, true)
  win.addEventListener('focusin', leave, true)
}

export function releaseDatabaseUndo(surface: HTMLElement) {
  if (active?.surface === surface) active = null
}

export function markDatabaseInput(target: EventTarget, typing: boolean) {
  if (typing) dirty.add(target)
  else dirty.delete(target)
}
