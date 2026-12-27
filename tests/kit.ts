import { webcrypto as wc, createHash } from 'node:crypto'
import { embedded, type Db } from '../server/db.js'
import { setMasterKey } from '../server/crypto.js'
import { createApp } from '../server/app.js'
import { newCode, seedTenant } from '../server/seed.js'

export const OFFICE = '198.51.100.7', HOME = '192.0.2.44'
export async function boot() {
  setMasterKey('ab'.repeat(32))
  const db = await embedded(); await db.migrate()
  const app = createApp({ db, demo: true, secureCookies: false, clientIp: (c) => c.req.header('x-test-ip') ?? OFFICE })
  return { db, app }
}
export type Kit = Awaited<ReturnType<typeof boot>>
export async function keys() {
  const k = await wc.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair
  const { kty, crv, x, y } = await wc.subtle.exportKey('jwk', k.publicKey)
  return { sign: k.privateKey, publicKey: { kty, crv, x, y } }
}
export class Client {
  cookie = ''; device = ''; ip = OFFICE
  constructor(public app: Kit['app'], public k: Awaited<ReturnType<typeof keys>>) {}
  async headers(method: string, path: string, raw: string, over: Record<string, string> = {}) {
    const u = new URL(path, 'http://x'); path = u.pathname + u.search
    const ts = over['x-ts'] ?? String(Date.now()), nonce = over['x-nonce'] ?? wc.randomUUID()
    const msg = [method, path, ts, nonce, createHash('sha256').update(raw).digest('hex')].join('\n')
    const sig = Buffer.from(await wc.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, this.k.sign, Buffer.from(msg))).toString('base64')
    return { 'content-type': 'application/json', 'x-test-ip': this.ip, 'x-device': this.device, 'x-ts': ts, 'x-nonce': nonce, 'x-sig': sig, cookie: this.cookie, ...over }
  }
  async raw(method: string, path: string, body?: unknown, over?: Record<string, string>) {
    const raw = body === undefined ? '' : JSON.stringify(body)
    const res = await this.app.request(path, { method, headers: await this.headers(method, path, raw, over), body: method === 'GET' ? undefined : raw })
    const set = res.headers.get('set-cookie'); if (set) this.cookie = set.split(';')[0]
    const t = await res.text(); let json: any = null; try { json = JSON.parse(t) } catch {}
    return { status: res.status, json, text: t }
  }
  /** A page always sends the version it shows. Tests that are not about versions get the present one filled in, as a fresh page would. */
  db?: Db
  async api(method: string, path: string, body?: any, over?: Record<string, string>) {
    const id = path.match(/^\/students\/([0-9a-f-]{36})$/)?.[1]
    if (this.db && method === 'PATCH' && id && body && body.version === undefined) { const [s] = await this.db.owner((q) => q(`SELECT version FROM students WHERE id=$1`, [id])); if (s) body = { ...body, version: s.version } }
    if (this.db && path === '/team/move' && Array.isArray(body?.students) && !body.versions) { const ids = body.students.filter((x: any) => /^[0-9a-f-]{36}$/.test(x)), rows = await this.db.owner((q) => q(`SELECT id,version FROM students WHERE id=ANY($1::uuid[])`, [ids])); body = { ...body, versions: Object.fromEntries(rows.map((r) => [r.id, r.version])) } }
    return this.raw(method, `/api/staff${path}`, body, over)
  }
  as(role: string) { return this.api('POST', '/demo/role', { role }) }
}
export async function office(kit: Kit) {
  const c = new Client(kit.app, await keys())
  const r = await c.raw('POST', '/api/demo/start', { publicKey: c.k.publicKey })
  if (r.status !== 200) throw new Error(r.text)
  c.device = r.json.device; c.db = kit.db
  if ((await c.as('counsellor')).status !== 200) throw new Error('role') // A practice office opens as the manager. Most tests start as a counsellor.
  return c
}
/** A real institution with ten people, each on their own registered computer with their own password. Nobody can switch roles here. */
export async function ten(kit: Kit) {
  const passwords: Record<string, string> = {}, t = await kit.db.tx('educrm_system', {}, async (q) => { const t = await seedTenant(q, { sandbox: false, test: true, name: 'Test Institute', passwords }); await q(`INSERT INTO networks (tenant_id,label,cidr) VALUES ($1,'Office','198.51.100.0/24')`, [t.tenant]); return t })
  const people: Record<string, Client> = {}
  for (const u of t.users) {
    const c = new Client(kit.app, await keys()); c.db = kit.db; c.ip = `198.51.100.${20 + t.users.indexOf(u)}`
    const code = await kit.db.tx('educrm_system', {}, (q) => newCode(q, t.tenant, `${u.name} computer`, null)); c.device = (await c.raw('POST', '/api/enrol', { code, publicKey: c.k.publicKey })).json.device
    const r = await c.raw('POST', '/api/login', { email: u.email, password: passwords[u.email] }); if (r.status !== 200) throw new Error(r.text)
    people[u.name.split(' ')[0].toLowerCase()] = c
  }
  return { ...t, people, passwords }
}
export type { Db }
