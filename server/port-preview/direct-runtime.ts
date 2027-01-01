// Runs in the page of a directly connected app: the opaque preview frame, or /p:PORT on the Mew origin.
export const directPreviewRuntime = String.raw`
function installDirectPreview(config) {
  const nativeOrigin = location.origin
  const app = new URL(config.virtualUrl)
  const virtualLocation = globalThis.__MEW_PORT_PREVIEW_GLOBAL__.location
  const base = config.basePath
  const socketBase = config.socketPath
  const nativeFetch = fetch.bind(window)
  const current = () => virtualLocation.href
  const resourceBase = () => config.resourceBase ?? current()

  function mapUrl(value) {
    const address = String(value)
    if (!address || address.startsWith('#') || /^(?:blob|data|about|javascript|mailto|tel):/i.test(address)) return address
    const url = new URL(address, resourceBase())
    if (url.pathname.startsWith(base + '/') && (url.origin === nativeOrigin || url.origin === app.origin)) {
      return url.pathname + url.search + url.hash
    }
    if (url.origin !== app.origin && url.origin !== nativeOrigin) return url.href
    return base + url.pathname + url.search + url.hash
  }

  Object.defineProperty(globalThis, '__MEW_PORT_PREVIEW_IMPORT__', {
    value(specifier, importer) {
      const value = String(specifier)
      if (!/^(?:\/|\.\.?\/|https?:\/\/)/i.test(value)) return value
      return mapUrl(new URL(value, importer))
    },
  })

  function socketUrl(value) {
    const url = new URL(String(value), resourceBase())
    if (!['ws:', 'wss:', 'http:', 'https:'].includes(url.protocol)) return url.href
    if (url.host !== app.host && url.host !== location.host) return url.href
    const proxy = new URL(socketBase + url.pathname + url.search, nativeOrigin)
    proxy.protocol = proxy.protocol === 'https:' ? 'wss:' : 'ws:'
    return proxy.href
  }

  // The outer HTTPS tunnel can carry its own credentials. Mark only headers
  // explicitly supplied by application code for use at the loopback origin.
  const appHeader = name => !['accept', 'accept-language', 'content-type', 'content-length', 'cookie', 'set-cookie',
    'host', 'origin', 'referer', 'connection', 'upgrade', 'transfer-encoding', 'te', 'trailer', 'trailers', 'keep-alive',
    'forwarded', 'clear-site-data', 'content-security-policy', 'service-worker-allowed', 'accept-encoding', 'user-agent'].includes(name)
    && !/^(?:x-mew-|x-forwarded-|proxy-|sec-)/i.test(name)
  const encodeHeaders = fields => btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(fields))))
  function outgoingHeaders(value) {
    const headers = new Headers(value)
    const explicit = [...headers].filter(([name]) => appHeader(name))
    for (const [name] of explicit) headers.delete(name)
    if (explicit.length) headers.set('x-mew-app-headers', encodeHeaders(explicit))
    return headers
  }
  window.fetch = (resource, options) => {
    const request = resource instanceof Request
    const mapped = mapUrl(request ? resource.url : resource)
    if (!mapped.startsWith(base + '/')) return nativeFetch(resource, options)
    const headers = outgoingHeaders(options?.headers ?? (request ? resource.headers : undefined))
    const input = request ? new Request(new URL(mapped, nativeOrigin), resource) : mapped
    return nativeFetch(input, { ...options, headers })
  }
  const xhrHeaders = new WeakMap()
  const xhrOpen = XMLHttpRequest.prototype.open, xhrSet = XMLHttpRequest.prototype.setRequestHeader, xhrSend = XMLHttpRequest.prototype.send
  XMLHttpRequest.prototype.open = function (method, url, ...args) {
    const mapped = mapUrl(url)
    if (mapped.startsWith(base + '/')) xhrHeaders.set(this, new Headers())
    else xhrHeaders.delete(this)
    return xhrOpen.call(this, method, mapped, ...args)
  }
  XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
    const headers = xhrHeaders.get(this)
    if (headers && appHeader(String(name).toLowerCase())) headers.append(name, value)
    else xhrSet.call(this, name, value)
  }
  XMLHttpRequest.prototype.send = function (body) {
    const headers = xhrHeaders.get(this)
    if (headers && [...headers].length) xhrSet.call(this, 'x-mew-app-headers', encodeHeaders([...headers]))
    return xhrSend.call(this, body)
  }
  if (window.EventSource) {
    window.EventSource = new Proxy(window.EventSource, {
      construct(type, [url, ...options]) { return Reflect.construct(type, [mapUrl(url), ...options]) },
    })
  }
  window.WebSocket = new Proxy(window.WebSocket, {
    construct(type, [url, ...protocols]) { return Reflect.construct(type, [socketUrl(url), ...protocols]) },
  })

  // The actual frame URL stays under the capability path during SPA navigation.
  for (const method of ['pushState', 'replaceState']) {
    const original = history[method].bind(history)
    history[method] = (state, title, url) => {
      const result = original(state, title, url == null ? url : mapUrl(url))
      globalThis.__mewBrowserVirtualUrl = current()
      return result
    }
  }

  const attributes = new Set(['action', 'background', 'cite', 'data', 'formaction', 'href', 'manifest', 'poster', 'src'])
  const setAttribute = Element.prototype.setAttribute
  function attributeValue(name, value) {
    if (attributes.has(name)) return mapUrl(value)
    if (name === 'srcset' && !String(value).trim().startsWith('data:')) {
      return String(value).split(',').map(candidate => candidate.replace(/^(\s*)(\S+)/, (_match, space, url) => space + mapUrl(url))).join(',')
    }
    return value
  }
  Element.prototype.setAttribute = function (name, value) {
    return setAttribute.call(this, name, attributeValue(String(name).toLowerCase(), value))
  }
  const elements = [
    [HTMLAnchorElement, 'href'], [HTMLAreaElement, 'href'], [HTMLAudioElement, 'src'],
    [HTMLBaseElement, 'href'], [HTMLButtonElement, 'formAction'], [HTMLEmbedElement, 'src'],
    [HTMLFormElement, 'action'], [HTMLIFrameElement, 'src'], [HTMLImageElement, 'src', 'srcset'],
    [HTMLInputElement, 'src', 'formAction'], [HTMLLinkElement, 'href'], [HTMLMediaElement, 'src'],
    [HTMLObjectElement, 'data'], [HTMLScriptElement, 'src'], [HTMLSourceElement, 'src', 'srcset'],
    [HTMLTrackElement, 'src'], [HTMLVideoElement, 'poster'],
  ]
  for (const [type, ...names] of elements) {
    for (const name of names) {
      const descriptor = Object.getOwnPropertyDescriptor(type.prototype, name)
      if (!descriptor?.set || !descriptor.configurable) continue
      Object.defineProperty(type.prototype, name, {
        ...descriptor, set(value) { descriptor.set.call(this, attributeValue(name.toLowerCase(), value)) },
      })
    }
  }

  const update = node => {
    if (!(node instanceof Element)) return
    for (const attribute of node.attributes) {
      const next = attributeValue(attribute.name, attribute.value)
      if (next !== attribute.value) setAttribute.call(node, attribute.name, next)
    }
  }
  new MutationObserver(records => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        update(node)
        node.querySelectorAll?.('*').forEach(update)
      }
    }
  }).observe(document, { childList: true, subtree: true })

  const control = message => nativeFetch(config.controlPath, {
    method: 'POST', body: JSON.stringify({ ...message, url: current() }), keepalive: true,
  }).catch(() => {})
  // Apps at /p:PORT share the browser's storage with Mew and each other.
  const prefixedStorage = native => {
    const prefix = config.storagePrefix
    const keys = () => Object.keys(native).filter(key => key.startsWith(prefix)).map(key => key.slice(prefix.length))
    const methods = {
      key: index => keys()[Number(index)] ?? null,
      getItem: key => native.getItem(prefix + key),
      setItem(key, value) { native.setItem(prefix + key, value) },
      removeItem(key) { native.removeItem(prefix + key) },
      clear() { for (const key of keys()) native.removeItem(prefix + key) },
    }
    return new Proxy(methods, {
      get(target, key) {
        if (key === 'length') return keys().length
        return Object.hasOwn(target, key) || typeof key === 'symbol' ? target[key] : target.getItem(key) ?? undefined
      },
      set(target, key, value) { target.setItem(key, value); return true },
      deleteProperty(target, key) { target.removeItem(key); return true },
      has: (target, key) => Object.hasOwn(target, key) || typeof key === 'string' && target.getItem(key) !== null,
      ownKeys: target => [...Object.keys(target), ...keys().filter(key => !Object.hasOwn(target, key))],
      getOwnPropertyDescriptor(target, key) {
        if (Object.hasOwn(target, key)) return { ...Reflect.getOwnPropertyDescriptor(target, key), enumerable: false }
        const value = typeof key === 'string' ? target.getItem(key) : null
        return value === null ? undefined : { configurable: true, enumerable: true, writable: true, value }
      },
    })
  }
  for (const kind of ['local', 'session']) {
    if (config.storagePrefix) {
      Object.defineProperty(window, kind + 'Storage', { configurable: true, value: prefixedStorage(window[kind + 'Storage']) })
      continue
    }
    const values = new Map(config.storage[kind])
    const store = {
      get length() { return values.size },
      key: index => Array.from(values.keys())[Number(index)] ?? null,
      getItem: key => values.get(String(key)) ?? null,
      setItem(key, value) {
        key = String(key); value = String(value)
        values.set(key, value)
        void control({ kind, op: 'set', key, value })
      },
      removeItem(key) {
        key = String(key); values.delete(key)
        void control({ kind, op: 'remove', key })
      },
      clear() { values.clear(); void control({ kind, op: 'clear' }) },
    }
    Object.defineProperty(window, kind + 'Storage', { configurable: true, value: store })
  }
  const cookies = new Map(config.cookies)
  Object.defineProperty(Document.prototype, 'cookie', {
    configurable: true,
    get() { return Array.from(cookies, ([key, value]) => key + '=' + value).join('; ') },
    set(cookie) {
      const first = String(cookie).split(';', 1)[0], index = first.indexOf('=')
      if (index > 0) cookies.set(first.slice(0, index).trim(), first.slice(index + 1).trim())
      void control({ kind: 'cookie', cookie: String(cookie) })
    },
  })
  Object.defineProperty(globalThis, '__MEW_PORT_PREVIEW_BASE_PATH__', { value: base })
  Object.defineProperty(Document.prototype, 'URL', { configurable: true, get: current })
  Object.defineProperty(Document.prototype, 'baseURI', { configurable: true, get: resourceBase })
}
installDirectPreview(c);
`
