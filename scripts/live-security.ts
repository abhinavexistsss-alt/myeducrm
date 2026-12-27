/** Attacks a running deployment from outside a browser. Usage: tsx scripts/live-security.ts <address> */
import { createHash, webcrypto as wc } from 'node:crypto'
const base = process.argv[2]!, k = (await wc.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair, { kty, crv, x, y } = await wc.subtle.exportKey('jwk', k.publicKey)
const start = await fetch(`${base}/api/demo/start`, { method: 'POST', body: JSON.stringify({ publicKey: { kty, crv, x, y } }) }), first = start.headers.get('set-cookie')!, { device } = (await start.json()) as any
let cookie = first.split(';')[0]!
const call = async (path: string, extra: Record<string, string> = {}, method = 'GET', body = '') => {
  const u = new URL(path, base), ts = String(Date.now()), n = wc.randomUUID(), m = [method, u.pathname + u.search, ts, n, createHash('sha256').update(body).digest('hex')].join('\n')
  const sig = Buffer.from(await wc.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, k.privateKey, Buffer.from(m))).toString('base64')
  const r = await fetch(u, { method, body: body || undefined, headers: { cookie, 'x-device': device, 'x-ts': ts, 'x-nonce': n, 'x-sig': sig, ...extra } }); return { status: r.status, body: (await r.json()) as any }
}
const fetchRole = async (role: string) => { const path = '/api/staff/demo/role', body = JSON.stringify({ role }), ts = String(Date.now()), n = wc.randomUUID(), m = ['POST', path, ts, n, createHash('sha256').update(body).digest('hex')].join('\n'); const sig = Buffer.from(await wc.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, k.privateKey, Buffer.from(m))).toString('base64'); const r = await fetch(base + path, { method: 'POST', body, headers: { cookie, 'x-device': device, 'x-ts': ts, 'x-nonce': n, 'x-sig': sig } }); const set = r.headers.get('set-cookie'); if (!set) throw new Error(`Changing to ${role} failed: ${r.status} ${(await r.text()).slice(0, 200)}`); return set.split(';')[0]! }
const results: [string, boolean][] = [], ok = (n: string, p: boolean) => results.push([n, p])
ok('session cookie is Secure, HttpOnly, SameSite=Strict and host-only', /^__Host-/.test(first) && /Secure/i.test(first) && /HttpOnly/i.test(first) && /SameSite=Strict/i.test(first))
cookie = await fetchRole('counsellor')
const q = await call('/api/staff/queue'); ok('a registered device on its network is served', q.status === 200)
const pages = await Promise.all(['/people', '/channels', '/security', '/setup', '/overview', '/automations'].map((p) => call(`/api/staff${p}`))); ok('a counsellor is refused on six management pages', pages.every((r) => r.status === 403))
const patch = await call(`/api/staff/students/${q.body.students[0].id}`, {}, 'PATCH', JSON.stringify({ stage: 'lost', lost_reason: 'No version sent' })); ok('a change without the version it was based on is refused', patch.status >= 400 && patch.status < 500)
const all = JSON.stringify((await call(`/api/staff/students/${q.body.students[0].id}`)).body); ok('a record shows no full phone number or email', !/(?:\+?91[ -]?)?55\d{8}/.test(all) && !/[a-z.]+@example\.com/i.test(all))
const hooks = await Promise.all(['wati/x/y', 'whatsapp/x', 'exotel-call/x/y', 'exotel-sms/x/y', 'application/x', 'call/x'].map((p) => fetch(`${base}/api/hooks/${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }))); ok('six provider addresses refuse a report without a valid key', hooks.every((r) => r.status >= 400 && r.status < 500))
const worker = await call('/api/connector/next', {}, 'POST', JSON.stringify({ up: true, version: '1', models: [] })); ok('a counsellor’s device cannot act as the AI computer', worker.status >= 400 && worker.status < 500)
cookie = await fetchRole('manager'); const drill = await call('/api/staff/demo/drill', {}, 'POST', '{}'); ok('the network drill starts for a manager', drill.status === 200)
const spoof = await Promise.all(([{ 'x-forwarded-for': '203.0.113.5' }, { 'x-real-ip': '203.0.113.5' }, { 'x-vercel-forwarded-for': '203.0.113.5' }, { forwarded: 'for=203.0.113.5' }] as Record<string, string>[]).map((h: Record<string, string>) => call('/api/staff/queue', h)))
ok('faking the office address in four different headers fails', spoof.every((r) => r.status === 403 && r.body.error === 'outside_office'))
ok('no signature, no data', (await fetch(`${base}/api/staff/queue`, { headers: { cookie } })).status === 401)
const page = await fetch(base); ok('security headers are present', !!page.headers.get('content-security-policy') && !!page.headers.get('strict-transport-security'))
for (const p of ['/.env', '/server/app.ts', '/package.json', '/api/index.ts']) { const r = await fetch(base + p), t = await r.text(); ok(`${p} is not served`, r.status === 404 && !/createApp|EDUCRM_|dependencies/.test(t)) }
const same = await Promise.all(Array.from({ length: 8 }, () => call('/api/staff/me', { 'x-nonce': 'x' }))); ok('eight malformed parallel requests are refused', same.every((r) => r.status === 401))
if (process.env.DATABASE_URL) {
  // Adds 110 invented students to this throwaway workspace, then opens them all at the same moment.
  const { default: pg } = await import('pg'), db = new pg.Client(process.env.DATABASE_URL.replace('sslmode=require', 'sslmode=verify-full')); await db.connect()
  const { rows } = await db.query(`INSERT INTO students (tenant_id,team_id,name) SELECT d.tenant_id,u.team_id,'Extra '||g FROM devices d JOIN LATERAL (SELECT team_id FROM users WHERE tenant_id=d.tenant_id AND name='Vikram Sethi' LIMIT 1) u ON true, generate_series(1,110) g WHERE d.id=$1 RETURNING id`, [device]); await db.end()
  await new Promise((r) => setTimeout(r, 15_500)) // The network drill above ends.
  const sw = await fetchRole('lead'), opened = await Promise.all(rows.map((r: any) => call(`/api/staff/students/${r.id}`, { cookie: sw })))
  const n = opened.filter((r) => r.status === 200).length, stop = opened.filter((r) => r.status === 429).length; ok(`110 records opened at once: ${n} allowed, ${stop} stopped, limit 80`, n <= 80 && n > 0 && n + stop === 110)
}
for (const [n, p] of results) console.log(p ? 'PASS' : 'FAIL', n)
if (results.some((r) => !r[1])) process.exitCode = 1
