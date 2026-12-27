/** Every staff request is signed by a key that the browser creates and never lets out, not even to this page. */
export class ApiError extends Error { constructor(public status: number, public code: string, message: string, public more: any = {}) { super(message) } }
const enc = new TextEncoder()
const b64 = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b)))
let offset = 0
interface Device { id: string; key: CryptoKey }

function store<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return new Promise((ok, no) => {
    const o = indexedDB.open('educrm', 1)
    o.onupgradeneeded = () => o.result.createObjectStore('device')
    o.onerror = () => no(new Error('This browser cannot store a device key. Leave private browsing and try again.'))
    o.onsuccess = () => { const r = fn(o.result.transaction('device', mode).objectStore('device')); r.onsuccess = () => { ok(r.result as T); o.result.close() }; r.onerror = () => no(r.error) }
  })
}
let cached: Device | null | undefined
export const device = async () => (cached === undefined ? (cached = (await store<Device>('readonly', (s) => s.get('current'))) ?? null) : cached)
export async function forget() { await store('readwrite', (s) => s.delete('current')); cached = null }
async function makeKey() {
  const k = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])) as CryptoKeyPair
  const { kty, crv, x, y } = await crypto.subtle.exportKey('jwk', k.publicKey)
  return { key: k.privateKey, publicKey: { kty, crv, x, y } }
}
async function keep(id: string, key: CryptoKey) { cached = { id, key }; await store('readwrite', (s) => s.put(cached, 'current')) }

export async function syncClock() { const t = Date.now(), r = await fetch('/api/health'); const j = await r.json(); offset = j.now - (t + Date.now()) / 2; return j as { demo: boolean; ai: string } }
export async function signedHeaders(method: string, path: string, raw: string, over: Record<string, string> = {}): Promise<Record<string, string>> {
  const d = await device(); if (!d) throw new ApiError(401, 'device_unknown', 'This device is not registered.')
  const u = new URL(path, location.origin), ts = String(Math.round(Date.now() + offset)), nonce = crypto.randomUUID()
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(raw)))].map((x) => x.toString(16).padStart(2, '0')).join('')
  const sig = b64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, d.key, enc.encode([method, u.pathname + u.search, ts, nonce, hash].join('\n'))))
  return { 'content-type': 'application/json', 'x-device': d.id, 'x-ts': ts, 'x-nonce': nonce, 'x-sig': sig, ...over }
}
async function read(r: Response) {
  const j = await r.json().catch(() => ({ error: 'server', message: 'The server did not answer. Check your connection and try again.' }))
  if (!r.ok) throw new ApiError(r.status, j.error, j.message, j)
  return j
}
export async function plain<T = any>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  return read(await fetch(path, { method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }))
}
export async function signed<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const raw = body === undefined ? '' : JSON.stringify(body)
  return read(await fetch(path, { method, headers: await signedHeaders(method, path, raw), body: method === 'GET' ? undefined : raw, credentials: 'same-origin' }))
}
export const api = {
  get: <T = any>(p: string) => signed<T>('GET', `/api/staff${p}`), post: <T = any>(p: string, b: unknown = {}) => signed<T>('POST', `/api/staff${p}`, b),
  patch: <T = any>(p: string, b: unknown) => signed<T>('PATCH', `/api/staff${p}`, b), del: <T = any>(p: string) => signed<T>('DELETE', `/api/staff${p}`),
}
export async function startDemo() { const k = await makeKey(); const r = await plain('POST', '/api/demo/start', { publicKey: k.publicKey }); await keep(r.device, k.key) }
export async function enrol(code: string) { const k = await makeKey(); const r = await plain('POST', '/api/enrol', { code: code.trim().toUpperCase(), publicKey: k.publicKey }); await keep(r.device, k.key) }
/** Opens a new institution with a one-time setup code. This browser becomes the manager's registered computer. */
export async function begin(b: Record<string, string>) { const k = await makeKey(); const r = await plain('POST', '/api/setup/begin', { ...b, code: b.code.trim().toUpperCase(), publicKey: k.publicKey }); await keep(r.device, k.key) }
/** An invited person chooses a password. The server decides whether the invitation also registers this browser. */
export async function join(code: string, password: string) {
  const clean = code.trim().toUpperCase(), has = await device()
  if (has) try { return await signed('POST', '/api/join', { code: clean, password }) } catch (e) { if (!(e instanceof ApiError) || e.code !== 'invalid') throw e }
  const k = await makeKey(), r = await plain('POST', '/api/join', { code: clean, password, publicKey: k.publicKey }); await keep(r.device, k.key); return r
}
