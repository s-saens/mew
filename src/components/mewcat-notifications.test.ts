import assert from 'node:assert/strict'
import test from 'node:test'
import { registerHooks } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { Window } from 'happy-dom'

const win = new Window({ url: 'https://localhost' })
for (const key of ['window', 'document', 'location', 'navigator', 'localStorage', 'HTMLElement', 'Element', 'SVGElement', 'Event', 'CustomEvent', 'ResizeObserver', 'MutationObserver']) {
  Object.defineProperty(globalThis, key, { value: (win as unknown as Record<string, unknown>)[key], configurable: true })
}
Object.defineProperty(globalThis, 'requestAnimationFrame', { value: win.requestAnimationFrame.bind(win), configurable: true })
Object.defineProperty(globalThis, 'cancelAnimationFrame', { value: win.cancelAnimationFrame.bind(win), configurable: true })
Object.defineProperty(globalThis, 'getComputedStyle', { value: win.getComputedStyle.bind(win), configurable: true })
Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: true, configurable: true })
Object.defineProperty(win, 'isSecureContext', { value: true, configurable: true })
localStorage.setItem('mew:locale', 'en')
registerHooks({
  resolve(specifier, context, nextResolve) {
    // Only the external HTTP boundary is replaced; hook delivery and UI use real modules.
    if (specifier === '../api/client' && context.parentURL?.endsWith('/use-mewcat-notifications.ts')) {
      return { url: 'data:text/javascript,export const fetchSystemStats = async () => { throw new Error("unexpected poll") }', shortCircuit: true }
    }
    if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
      const base = new URL(specifier, context.parentURL)
      for (const extension of ['.ts', '.tsx']) {
        const url = new URL(base.href + extension)
        if (existsSync(fileURLToPath(url))) return nextResolve(url.href, context)
      }
    }
    return nextResolve(specifier, context)
  },
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', shortCircuit: true, source: '' }
    if (url.endsWith('.tsx')) return { format: 'module', shortCircuit: true, source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2023 } }).outputText }
    return nextLoad(url, context)
  },
})
const [{ createElement: h, act }, { createRoot }, { I18nProvider }, ui, store, { useMewcatNotifications }] = await Promise.all([
  import('react'), import('react-dom/client'), import('../i18n.tsx'), import('./mewcat-notifications.tsx'),
  import('../utils/mewcat-notifications.ts'), import('../hooks/use-mewcat-notifications.ts'),
])

const { HeaderMenu } = await import('./HeaderMenu.tsx')

async function mount(child: ReturnType<typeof h>) {
  const element = document.createElement('div')
  document.body.append(element)
  const root = createRoot(element)
  await act(async () => root.render(h(I18nProvider, null, child)))
  return { element, close: async () => { await act(async () => root.unmount()); element.remove() } }
}

test('header receives actionable notices without a cat; cat channel and visual preference stay independent', async () => {
  store.clearMewcatNotices()
  store.setNotificationPreferences({ visual: true, mewcat: true })
  const header = await mount(h(HeaderMenu, { notifications: true, items: [{ id: 'settings', group: 'mew', label: 'Settings', icon: null, onSelect: () => {} }] }))
  const cat = await mount(h(ui.MewcatNotifications, { hasCat: false }))
  const opened: unknown[] = []
  const listen = (event: Event) => opened.push((event as CustomEvent).detail.target)
  window.addEventListener(store.OPEN_NOTICE_EVENT, listen)
  const trigger = header.element.querySelector('button')!
  const badge = () => header.element.querySelector('[data-menu-notification-count]')
  const openHistory = async () => {
    await act(async () => trigger.click())
    const menu = document.querySelector('[role="menu"]')!
    await act(async () => [...menu.querySelectorAll('button')].find(button => button.textContent === 'View all')!.click())
    return document.querySelector('[role="dialog"]')!
  }
  assert.ok(trigger)
  assert.equal(badge(), null)
  await act(async () => store.publishMewcatNotice({ key: 'ui-error', kind: 'error', level: 'danger', source: 'Codex', target: { tabId: 'tab', cwd: '/work' } }))
  assert.equal(document.body.querySelector('[role="status"]'), null)
  assert.equal(badge()!.textContent, '1')
  assert.equal(trigger.getAttribute('aria-label'), 'Menu')
  const dialog = await openHistory()
  assert.match(dialog.textContent!, /encountered an error/)
  await act(async () => [...dialog.querySelectorAll('button')].find(button => button.textContent!.includes('encountered an error'))!.click())
  assert.deepEqual(opened, [{ tabId: 'tab', cwd: '/work' }])
  assert.equal(badge(), null)
  await act(async () => store.publishMewcatNotice({ key: 'ui-memory', kind: 'memory', level: 'warning', source: '95%', target: 'system' }))
  const activeCat = await mount(h(ui.MewcatNotifications, { hasCat: true }))
  assert.ok(document.body.querySelector('[role="status"]'))
  await act(async () => store.setNotificationPreferences({ mewcat: false }))
  assert.equal(document.body.querySelector('[role="status"]'), null)
  assert.equal(badge()!.textContent, '1', 'the menu retains the same queue when the cat channel is disabled')
  await act(async () => store.setNotificationPreferences({ visual: false }))
  assert.equal(badge(), null)
  assert.ok(trigger.isConnected, 'disabling visual notices keeps the workspace menu available')
  await act(async () => trigger.click())
  assert.equal(document.querySelector('[role="group"][aria-label="Notifications"]'), null)
  await act(async () => [...document.querySelectorAll('[role="menu"] button')].find(button => button.textContent === 'Settings')!.click())
  await act(async () => store.setNotificationPreferences({ visual: true, mewcat: true }))
  await openHistory()
  await act(async () => (document.querySelector('[aria-label="Dismiss notification: 95%"]') as HTMLElement).click())
  assert.equal(badge(), null)
  assert.match(document.querySelector('[role="dialog"]')!.textContent!, /No new notifications/)
  await act(async () => (document.querySelector('[role="dialog"] [aria-label="Close"]') as HTMLElement).click())
  window.removeEventListener(store.OPEN_NOTICE_EVENT, listen)
  await header.close(); await cat.close(); await activeCat.close()
})

test('unsupported desktop API leaves in-app settings usable', async () => {
  const view = await mount(h(ui.MewcatNotificationSettings))
  assert.match(view.element.textContent!, /HTTPS or localhost/)
  const inputs = view.element.querySelectorAll('input')
  assert.equal(inputs[2].disabled, true)
  assert.equal(inputs[0].disabled, false)
  assert.equal(inputs[3].disabled, false)
  await view.close()
})

test('notification settings omit the monitoring scope footer and retain test guidance', async () => {
  const view = await mount(h(ui.MewcatNotificationSettings))
  assert.doesNotMatch(view.element.textContent!, /Agent alerts cover connected chat tabs|Keep the mew browser tab open|Terminal-only agents/)
  assert.match(view.element.textContent!, /For a browser notification test, switch to another app or tab within 3 seconds/)
  assert.ok([...view.element.querySelectorAll('button')].some(button => button.textContent === 'Send test notification'))
  await view.close()
})

test('approval focus defaults on, can be disabled immediately and keeps the Mewpet alert until resolved', async () => {
  store.setNotificationPreferences({ autoOpenApproval: true, visual: true, mewcat: true, desktop: false, sound: false, resources: false })
  function Delivery() { useMewcatNotifications(false, 'approval-test'); return null }
  const delivery = await mount(h(Delivery))
  const settings = await mount(h(ui.MewcatNotificationSettings))
  const cat = await mount(h(ui.MewcatNotifications, { hasCat: true }))
  const opened: unknown[] = []
  const listen = (event: Event) => opened.push((event as CustomEvent).detail.target)
  window.addEventListener(store.OPEN_NOTICE_EVENT, listen)
  const target = { tabId: 'approval-tab', cwd: '/work' }
  const approval = { key: 'focus-approval', kind: 'permission', level: 'warning', source: 'Codex', target } as const
  await act(async () => store.publishMewcatNotice(approval))
  assert.deepEqual(opened, [target])
  assert.match(document.body.querySelector('[role="status"]')?.textContent ?? '', /needs your approval/)
  assert.equal(cat.element.querySelector('aside'), null)
  const toggle = settings.element.querySelector('input[aria-label="Open agent session when approval is needed"]') as HTMLInputElement
  assert.equal(toggle.checked, true)
  await act(async () => toggle.click())
  assert.equal(toggle.checked, false)
  assert.equal(JSON.parse(localStorage.getItem(store.NOTIFICATION_KEY)!).autoOpenApproval, false)
  await act(async () => store.publishMewcatNotice({ ...approval, key: 'focus-disabled' }))
  assert.equal(opened.length, 1, 'disabled auto focus preserves the current task')
  assert.match(document.body.querySelector('[role="status"]')?.textContent ?? '', /needs your approval/)
  await act(async () => { store.resolveMewcatNotice('focus-approval'); store.resolveMewcatNotice('focus-disabled') })
  assert.equal(document.body.querySelector('[role="status"]'), null)
  window.removeEventListener(store.OPEN_NOTICE_EVENT, listen)
  await delivery.close(); await settings.close(); await cat.close()
})

test('OS delivery requires permission, preference and an inactive window; payload omits source', async () => {
  class FakeNotification {
    static permission = 'granted'
    static sent: FakeNotification[] = []
    title: string
    options: NotificationOptions
    onclick: (() => void) | null = null
    onclose: (() => void) | null = null
    closed = false
    constructor(title: string, options: NotificationOptions) { this.title = title; this.options = options; FakeNotification.sent.push(this) }
    close() { this.closed = true; this.onclose?.() }
  }
  Object.defineProperty(globalThis, 'Notification', { value: FakeNotification, configurable: true })
  Object.defineProperty(win, 'Notification', { value: FakeNotification, configurable: true })
  let focused = true
  Object.defineProperty(document, 'hasFocus', { value: () => focused, configurable: true })
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
  store.setNotificationPreferences({ desktop: true, sound: false, mewcat: false })
  function Harness() { useMewcatNotifications(false, 'user@example.test'); return null }
  const view = await mount(h(Harness))
  const send = (key: string) => store.publishMewcatNotice({ key, kind: 'error', level: 'danger', source: 'SECRET project name' })
  await act(async () => send('focused'))
  assert.equal(FakeNotification.sent.length, 0)
  focused = false
  await act(async () => send('unfocused'))
  assert.equal(FakeNotification.sent.length, 1)
  assert.ok(!JSON.stringify(FakeNotification.sent[0]).includes('SECRET'))
  assert.equal(FakeNotification.sent[0].options.silent, true)
  await act(async () => store.publishMewcatNotice({ key: 'desktop-agent', kind: 'complete', level: 'success', source: 'PRIVATE project name', target: { tabId: 'agent-tab', cwd: '/private/project' } }))
  assert.equal(FakeNotification.sent.length, 2)
  assert.equal(FakeNotification.sent[1].title, 'mew · All queued agent work is complete')
  assert.ok(!JSON.stringify(FakeNotification.sent[1]).includes('/private/project'))
  const opened: unknown[] = []
  const onOpen = (event: Event) => opened.push((event as CustomEvent).detail.target)
  window.addEventListener(store.OPEN_NOTICE_EVENT, onOpen)
  const previousFocus = window.focus
  window.focus = () => {}
  await act(async () => FakeNotification.sent[1].onclick?.())
  assert.deepEqual(opened, [{ tabId: 'agent-tab', cwd: '/private/project' }])
  assert.equal(FakeNotification.sent[1].closed, true)
  window.focus = previousFocus
  window.removeEventListener(store.OPEN_NOTICE_EVENT, onOpen)
  FakeNotification.permission = 'denied'
  await act(async () => send('denied'))
  assert.equal(FakeNotification.sent.length, 2)
  FakeNotification.permission = 'granted'
  await act(async () => store.setNotificationPreferences({ desktop: false }))
  await act(async () => send('disabled'))
  assert.equal(FakeNotification.sent.length, 2)
  await view.close()
  assert.equal(FakeNotification.sent[0].closed, true)
  Reflect.deleteProperty(globalThis, 'Notification')
  Reflect.deleteProperty(win, 'Notification')
})
