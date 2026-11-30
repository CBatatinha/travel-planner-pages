const bundleName = 'planner-4e10b64f613b3529.bin'
const cachePrefix = 'protected-trip-planner:' + self.registration.scope + ':'
const cacheName = cachePrefix + bundleName
const home = new URL(self.registration.scope)
const app = new URL('app/', home)
const bundleUrl = new URL(bundleName, home)
const textDecoder = new TextDecoder()
const encoder = new TextEncoder()
const tickets = new Map()
const sessions = new Map()
const shellFiles = ['', 'unlock.js', 'unlock.css', 'session.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png']

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName)
    await cache.addAll(shellFiles.map(path => new URL(path, home)))
    await self.skipWaiting()
  })())
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys()
    await Promise.all(names.filter(name => name.startsWith(cachePrefix) && name !== cacheName).map(name => caches.delete(name)))
    await self.clients.claim()
  })())
})

async function readBundle() {
  const cache = await caches.open(cacheName)
  let response = await cache.match(bundleUrl)
  if (!response) {
    response = await fetch(bundleUrl)
    if (!response.ok) throw new Error('Encrypted download unavailable')
    await cache.put(bundleUrl, response.clone())
  }
  return new Uint8Array(await response.arrayBuffer())
}

async function deriveKey(password, salt) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' },
    material, { name: 'AES-GCM', length: 256 }, false, ['decrypt'],
  )
}

async function openBundle(key, bundle) {
  const clear = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: bundle.slice(16, 28) }, key, bundle.slice(28),
  )
  const stream = new Blob([clear]).stream().pipeThrough(new DecompressionStream('gzip'))
  const json = textDecoder.decode(await new Response(stream).arrayBuffer())
  return { key, files: JSON.parse(json) }
}

async function authorize(password) {
  const bundle = await readBundle()
  const key = await deriveKey(password, bundle.slice(0, 16))
  return openBundle(key, bundle)
}

self.addEventListener('message', event => {
  const source = event.source
  const port = event.ports[0]
  const { type, password } = event.data ?? {}
  if (!source || !source.url.startsWith(home.href)) return
  if (type === 'lock') {
    sessions.delete(source.id)
    return
  }
  if (!port) return
  event.waitUntil((async () => {
    if (type === 'read-key') {
      const session = await sessions.get(source.id)
      port.postMessage({ key: session?.key })
    }
    if (type === 'unlock' && typeof password === 'string' && password.length <= 512) {
      try {
        const session = await authorize(password)
        const clients = new Set((await self.clients.matchAll()).map(client => client.id))
        for (const id of sessions.keys()) if (!clients.has(id)) sessions.delete(id)
        const now = Date.now()
        for (const [ticket, entry] of tickets) if (entry.expires < now) tickets.delete(ticket)
        const ticket = crypto.randomUUID()
        tickets.set(ticket, { session, expires: now + 30000 })
        port.postMessage({ ticket })
      } catch (error) {
        port.postMessage({
          message: error instanceof DOMException && error.name === 'OperationError'
            ? 'That password is incorrect.'
            : 'Could not download the planner. Connect to the internet and try again.',
        })
      }
    }
  })())
})

async function recoverSession(id) {
  const client = await self.clients.get(id)
  if (!client?.url.startsWith(app.href)) return null
  const key = await new Promise(resolve => {
    const channel = new MessageChannel()
    const timeout = setTimeout(() => { channel.port1.close(); resolve(null) }, 2500)
    channel.port1.onmessage = ({ data }) => {
      clearTimeout(timeout)
      channel.port1.close()
      resolve(data?.key)
    }
    client.postMessage({ type: 'recover-key' }, [channel.port2])
  })
  if (!key) return null
  try { return await openBundle(key, await readBundle()) }
  catch { return null }
}

async function sessionFor(id) {
  if (!id) return null
  let pending = sessions.get(id)
  if (!pending) {
    pending = recoverSession(id).catch(() => null)
    sessions.set(id, pending)
  }
  const session = await pending
  if (!session && sessions.get(id) === pending) sessions.delete(id)
  return session
}

function unlockNavigation(event, url) {
  const ticket = url.searchParams.get('ticket')
  const entry = tickets.get(ticket)
  if (!entry || entry.expires < Date.now() || !event.resultingClientId || url.pathname !== app.pathname) return null
  tickets.delete(ticket)
  sessions.set(event.resultingClientId, Promise.resolve(entry.session))
  return entry.session
}

async function protectedResponse(event, url) {
  const navigation = event.request.mode === 'navigate'
  const session = navigation ? unlockNavigation(event, url) : await sessionFor(event.clientId)
  if (!session) return navigation ? Response.redirect(home.href, 303) : new Response('Locked', { status: 403 })
  const path = navigation ? 'index.html' : url.pathname.slice(app.pathname.length)
  const file = Object.hasOwn(session.files, path) && session.files[path]
  if (!file) return new Response('Unavailable', { status: 404 })
  const buffer = Uint8Array.from(atob(file.data), character => character.charCodeAt(0))
  return new Response(buffer, {
    headers: { 'Content-Type': file.type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  })
}

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return
  const url = new URL(event.request.url)
  if (!url.href.startsWith(home.href)) return
  if (url.href.startsWith(app.href)) {
    event.respondWith(protectedResponse(event, url))
    return
  }
  const isShell = url.pathname === home.pathname || url.pathname === new URL('index.html', home).pathname
  const path = url.pathname.slice(home.pathname.length)
  if (isShell || shellFiles.includes(path)) {
    event.respondWith((async () => {
      const cache = await caches.open(cacheName)
      return (await cache.match(isShell ? home : url, { ignoreSearch: true })) ?? fetch(event.request)
    })())
  }
})
