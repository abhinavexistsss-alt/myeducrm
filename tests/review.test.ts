/** Attacks found by an independent review. Each one worked once. Each test passes only while the hole stays closed. */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createHmac } from 'node:crypto'
import { boot, Client, keys, office, type Kit } from './kit.js'
import { hmac } from '../server/crypto.js'
import { scrub } from '../server/privacy.js'
import { structureNote } from '../server/ai.js'

let kit: Kit
beforeAll(async () => { kit = await boot() }, 60_000)
let n = 0
const ip = () => `100.64.${(n >> 8) & 255}.${n++ & 255}`
const pub = async (key: string, b: object, from = ip()) => { const r = await kit.app.request(`/api/public/${key}/enquiry`, { method: 'POST', headers: { 'x-test-ip': from }, body: JSON.stringify(b) }); return { status: r.status, json: await r.json() as any } }
const chat = async (v: string) => (await kit.app.request('/api/public-chat', { headers: { 'x-visitor': v, 'x-test-ip': ip() } })).text()
const say = (v: string, message: string) => kit.app.request('/api/public-chat', { method: 'POST', headers: { 'x-visitor': v, 'x-test-ip': ip() }, body: JSON.stringify({ message }) })
const setup = async (role = 'manager') => { const c = await office(kit); if (role !== 'counsellor') await c.as(role); const me = (await c.api('GET', '/me')).json; const [t] = await kit.db.owner((q) => q(`SELECT id FROM tenants WHERE intake_key=$1`, [me.intake])); return { c, key: me.intake as string, tenant: t.id as string } }
const find = async (c: Client, name: string) => (await c.api('GET', `/students?search=${encodeURIComponent(name)}`)).json.students
const logs = async (t: string) => Number((await kit.db.owner((q) => q(`SELECT count(*) AS n FROM audit_log WHERE tenant_id=$1`, [t])))[0].n)
const hook = async (ch: string, key: string, tenant: string, b: object) => { const raw = JSON.stringify(b), ts = Math.floor(Date.now() / 1000); return kit.app.request(`/api/hooks/${ch}/${key}`, { method: 'POST', body: raw, headers: { 'x-educrm-signature': `t=${ts},v1=${createHmac('sha256', hmac('hook', tenant)).update(`${ts}.${raw}`).digest('hex')}` } }) }

describe('public chat identity', () => {
  it('a stranger who types a phone number sees only their own chat, and staff are warned', async () => {
    const { c, key } = await setup()
    const victim = (await pub(key, { name: 'Victim One', phone: '5561234567', message: 'Hello, I need help' })).json.visitor
    const thief = (await pub(key, { name: 'x', phone: '5561234567', message: 'hi' })).json.visitor
    await say(victim, 'My father lost his job, is there aid?')
    const [s] = await find(c, 'Victim One')
    await c.api('POST', `/students/${s.id}/messages`, { channel: 'webchat', body: 'Your scholarship case 77 is approved', reply_to: (await c.api('GET', `/students/${s.id}`)).json.timeline.find((i: any) => i.body.startsWith('My father')).id })
    const seen = await chat(thief)
    expect(seen).not.toContain('My father lost his job'); expect(seen).not.toContain('scholarship case 77'); expect(await chat(victim)).toContain('scholarship case 77')
    await say(thief, 'I withdraw my application')
    const row = (await c.api('GET', `/students/${s.id}`)).json.timeline.find((i: any) => i.body === 'I withdraw my application'); expect(row.meta.unconfirmed).toBe(true)
  })
  it('a number written in a message is not attached to the sender', async () => {
    const { key } = await setup()
    const thief = (await pub(key, { name: 'Squatter', phone: '5569990001', message: 'also reach me on 5569990002' })).json.visitor
    await pub(key, { name: 'Real Owner', phone: '5569990002', message: 'My private family question' })
    expect(await chat(thief)).not.toContain('My private family question')
  })
  it('a stranger who knows an email cannot add their own number to the record', async () => {
    const { c, key, tenant } = await setup()
    expect((await hook('email', key, tenant, { id: 'm1', body: 'Please send details', name: 'Mail Only', email: 'mail.only@example.com' })).status).toBe(200)
    await pub(key, { name: 'x', phone: '5560000666', email: 'mail.only@example.com', message: 'hi' })
    const [s] = await find(c, 'Mail Only')
    const r = await c.api('POST', `/students/${s.id}/messages`, { channel: 'call', body: 'Call' })
    expect(r.status).toBe(409); expect(r.json.message).toMatch(/no phone number/)
  })
  it('HOLDS: enquiry answers look the same for known and unknown numbers', async () => {
    const { key } = await setup()
    const a = await pub(key, { name: 'A', phone: '5561110001', message: 'hi' }), b = await pub(key, { name: 'A', phone: '5561110001', message: 'hi' })
    expect([a.status, Object.keys(a.json)]).toEqual([b.status, Object.keys(b.json)])
  })
})

describe('scrubbing', () => {
  const leaks = ['9876543210,9123456780', 'Marks 82,9876543210', '९८७६५४३२१०', '98765\u200b43210', '98765:43210']
  it('hides numbers with odd separators, scripts and invisible characters', () => { for (const t of leaks) expect(scrub(t).clean, t).not.toMatch(/\d{5}|\p{Nd}{5}/u); expect(scrub('Fees ₹11,80,000 and 8,40,000 in 2027').clean).toBe('Fees ₹11,80,000 and 8,40,000 in 2027') })
  it('keeps two joined numbers from the counsellor and the model', async () => {
    const { c, key } = await setup()
    await pub(key, { name: 'Comma Person', phone: '5562223334', message: 'Call 9876543210,9123456780' })
    const [s] = await find(c, 'Comma Person'); expect((await c.api('GET', `/students/${s.id}`)).text).not.toContain('9876543210')
    process.env.OLLAMA_URL = 'http://localhost:1'; const f = vi.fn(async (_u: string, _i: any) => new Response('{}')); vi.stubGlobal('fetch', f)
    await structureNote('Call 9876543210,9123456780'); expect(f.mock.calls[0][1].body).not.toContain('9876543210')
  })
  afterEach(() => { delete process.env.OLLAMA_URL; vi.unstubAllGlobals() })
  it('hides a number typed in the programme box everywhere', async () => {
    const { c, key } = await setup()
    await pub(key, { name: 'Reason Person', phone: '5562223335', programme: 'MBA-9876543210', message: 'hi' })
    const [s] = await find(c, 'Reason Person'); const r = (await c.api('GET', `/students/${s.id}`)).json
    expect(r.programme).not.toContain('9876543210'); expect(r.allocation_reason).not.toContain('9876543210')
  })
  it('hides contacts in network labels and answers', async () => {
    const { c } = await setup()
    await c.api('POST', '/networks', { label: 'x 9876543210', cidr: '198.51.100.9' }); await c.api('POST', '/answers', { topic: 'fees', title: 't', body: 'riya@example.com' })
    expect((await c.api('GET', '/security')).text).not.toContain('9876543210'); expect((await c.api('GET', '/answers')).text).not.toContain('riya@example.com')
  })
})

describe('disclosure and logging', () => {
  it('the access record counts towards the list limit and is itself logged', async () => {
    const { c, key, tenant } = await setup()
    for (let i = 0; i < 260; i++) await pub(key, { name: `Harvest ${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}`, phone: `55${String(70000000 + i)}`, message: 'hi' })
    const before = await logs(tenant), names = new Set<string>(); let at: number | undefined
    for (;;) { const rows = (await c.api('GET', `/audit${at ? `?before=${at}` : ''}`)).json; if (!rows.length || rows.error) break; for (const r of rows) if (r.student) names.add(r.student); at = rows.at(-1).seq }
    expect(names.size).toBeLessThanOrEqual(250); expect(await logs(tenant)).toBeGreaterThan(before)
  }, 60_000)
  it('KNOWN LIMIT: repeating the same list within ten minutes adds no second entry', async () => {
    const { c, tenant } = await setup(); await c.api('GET', '/students'); await c.api('GET', '/overview'); const b = await logs(tenant)
    expect((await c.api('GET', '/students')).json.students.length).toBe(25); expect((await c.api('GET', '/overview')).json.topics[0].example).toBeTruthy(); expect(await logs(tenant)).toBe(b)
  })
  it('capture gives one neutral answer for a colleague’s student and adds no contact', async () => {
    const { c, tenant } = await setup('counsellor')
    const id = (await c.api('GET', '/demo/target')).json.id
    const [s] = await kit.db.owner((q) => q(`SELECT name FROM students WHERE id=$1`, [id])); const email = `${s.name.toLowerCase().replace(' ', '.')}@example.com`
    const r = await c.api('POST', '/students', { name: 'x', phone: '5563334445', email, programme: 'MBA', channel: 'walkin', note: 'planted text' })
    expect(r.json).toMatchObject({ created: true, visible: false, id: null, reason: expect.stringMatching(/^Saved/) })
    const [k] = await kit.db.owner((q) => q(`SELECT (SELECT count(*)::int FROM interactions WHERE student_id=$1 AND body='planted text') AS i,(SELECT count(*)::int FROM student_contacts WHERE student_id=$1 AND kind='phone') AS p`, [id]))
    expect(k).toEqual({ i: 1, p: 1 }); expect(tenant).toBeTruthy()
  })
  it('removing the newest entries, or all of them, is noticed', async () => {
    const { c, tenant } = await setup(); for (let i = 0; i < 3; i++) await c.api('POST', '/devices/codes', { label: `x${i}` })
    const full = (await c.api('GET', '/audit/verify')).json
    // The trigger stays on: the purge setting alone opens single entries to the owner.
    const cut = (from: number) => kit.db.owner(async (q) => { await q(`SELECT set_config('app.purging_tenant',$1,true)`, [tenant]); await q(`DELETE FROM audit_log WHERE tenant_id=$1 AND seq>=$2`, [tenant, from]) })
    await cut(full.entries - 1); expect((await c.api('GET', '/audit/verify')).json).toMatchObject({ ok: false })
    await cut(1); expect((await c.api('GET', '/audit/verify')).json).toMatchObject({ ok: false })
  })
  it('sign-out is recorded', async () => {
    const { c, tenant } = await setup(); const b = await logs(tenant); await c.api('POST', '/logout'); expect(await logs(tenant)).toBe(b + 1)
  })
})

describe('denial of service', () => {
  it('an unregistered caller behind the office address cannot lock out staff', async () => {
    const { c } = await setup(); c.ip = '198.51.100.77'; await c.raw('POST', '/api/demo/rejoin'); expect((await c.api('GET', '/me')).status).toBe(200)
    for (let i = 0; i < 700; i++) await kit.app.request('/api/staff/me', { headers: { 'x-test-ip': c.ip } })
    expect((await c.api('GET', '/me')).status).toBe(200)
  }, 60_000)
  it('junk enquiries do not use up counsellors, and leads can see unassigned students', async () => {
    const { c, key } = await setup(); let k = 0, un = 0
    for (; k < 120 && !un; k++) { await pub(key, { name: `Junk`, phone: `55${String(80000000 + k)}`, message: 'hi' }); un = (await kit.db.owner((q) => q(`SELECT count(*)::int AS n FROM students s JOIN tenants t ON t.id=s.tenant_id WHERE t.intake_key=$1 AND s.owner_id IS NULL`, [key])))[0].n }
    expect(un).toBe(0); await kit.db.owner((q) => q(`UPDATE students SET owner_id=NULL, team_id=NULL WHERE id=(SELECT s.id FROM students s JOIN tenants t ON t.id=s.tenant_id WHERE t.intake_key=$1 LIMIT 1)`, [key]))
    await c.as('lead'); expect((await c.api('GET', '/overview')).json.totals.unassigned).toBe(1)
  }, 60_000)
  it('KNOWN LIMIT: five wrong passwords on an office device pause the account', async () => {
    const { c, tenant } = await setup(); const { hashPassword } = await import('../server/crypto.js'); const h = await hashPassword('right')
    const [m] = await kit.db.owner((q) => q(`UPDATE users SET password_hash=$2 WHERE tenant_id=$1 AND role='manager' RETURNING email`, [tenant, h]))
    c.ip = '198.51.100.78'; await c.raw('POST', '/api/demo/rejoin')
    for (let i = 0; i < 5; i++) await c.raw('POST', '/api/login', { email: m.email, password: 'no' })
    expect((await c.raw('POST', '/api/login', { email: m.email, password: 'right' })).status).toBe(401)
  })
})

describe('promises that hold', () => {
  it('HOLDS: parallel use of one nonce or one enrolment code succeeds once', async () => {
    const { c } = await setup(); const r = await Promise.all(Array.from({ length: 8 }, () => c.api('GET', '/me', undefined, { 'x-nonce': 'same-nonce-00000001', 'x-ts': String(Date.now()) })))
    expect(r.filter((x) => x.status === 200).length).toBe(1)
    const { code } = (await c.api('POST', '/devices/codes', { label: 'a' })).json, k = await keys()
    const e = await Promise.all(Array.from({ length: 6 }, () => new Client(kit.app, k).raw('POST', '/api/enrol', { code, publicKey: k.publicKey }))); expect(e.filter((x) => x.status === 200).length).toBe(1)
  })
  it('HOLDS: query, method and body changes break the signature', async () => {
    const { c } = await setup(); const try1 = async (signed: [string, string, string], sent: [string, string, string]) => (await kit.app.request(sent[1], { method: sent[0], headers: await c.headers(...signed), body: ['GET', 'HEAD'].includes(sent[0]) ? undefined : sent[2] })).status
    const p = '/api/staff/students'
    expect(await try1(['GET', p, ''], ['GET', `${p}?page=1`, ''])).toBe(401); expect(await try1(['GET', p, ''], ['HEAD', p, ''])).toBe(401); expect(await try1(['GET', p, ''], ['OPTIONS', p, ''])).toBe(401)
    expect(await try1(['POST', p, '{}'], ['POST', p, '{"a":1}'])).toBe(401)
    expect((await c.api('GET', '/me', undefined, { 'x-device': `${c.device}, ${c.device}` })).status).toBe(401)
  })
  it('HOLDS: demo endpoints are closed when demo mode is off', async () => {
    const { createApp } = await import('../server/app.js'); const { c } = await setup()
    c.app = createApp({ db: kit.db, demo: false, secureCookies: false, clientIp: (x) => x.req.header('x-test-ip') ?? '' })
    for (const [m, p, b] of [['POST', '/demo/role', { role: 'manager' }], ['POST', '/demo/drill'], ['GET', '/demo/target'], ['POST', '/demo/student-message', {}]] as const) expect((await c.api(m, p, b)).status, p).toBe(404)
    expect((await c.raw('POST', '/api/demo/rejoin')).status).toBe(404); expect((await c.raw('POST', '/api/demo/start', {})).status).toBe(404)
  })
  it('HOLDS: a colleague’s contact, chat and record are not readable after a move', async () => {
    const { c } = await setup('lead'); const [s] = (await c.api('GET', '/students')).json.students, o = (await c.api('GET', '/overview')).json.team.find((x: any) => x.name !== s.owner && x.name !== 'Ananya Rao')
    await c.api('PATCH', `/students/${s.id}`, { owner_id: o.id }); await c.as('counsellor'); expect((await c.api('GET', `/students/${s.id}`)).status).toBe(404)
  })
})
