import { beforeAll, describe, expect, it } from 'vitest'
import { createHmac } from 'node:crypto'
import { boot, Client, HOME, keys, office, type Kit } from './kit.js'
import { hmac } from '../server/crypto.js'

let kit: Kit, c: Client
beforeAll(async () => { kit = await boot(); c = await office(kit) }, 60_000)
const events = async (action: string) => (await kit.db.owner((q) => q(`SELECT * FROM audit_log WHERE action=$1 ORDER BY at DESC`, [action])))
const other = async () => (await c.api('GET', '/demo/target')).json.id as string

describe('registered devices and office network', () => {
  it('opens for a registered device in the office', async () => expect((await c.api('GET', '/queue')).status).toBe(200))
  it('refuses a stolen session cookie on an unregistered device', async () => {
    const thief = new Client(kit.app, await keys()); thief.cookie = c.cookie; thief.device = c.device
    expect((await thief.api('GET', '/queue')).json.error).toBe('bad_signature')
    thief.device = crypto.randomUUID(); expect((await thief.api('GET', '/queue')).json.error).toBe('device_unknown')
  })
  it('refuses the registered device outside the office, and records it', async () => {
    c.ip = HOME; const r = await c.api('GET', '/queue'); c.ip = '198.51.100.7'
    expect([r.status, r.json.error]).toEqual([403, 'outside_office']); expect((await events('access.network')).length).toBe(1)
  })
  it('ignores forwarded address headers', async () => {
    c.ip = HOME; const r = await c.api('GET', '/queue', undefined, { 'x-forwarded-for': '198.51.100.7', 'x-real-ip': '198.51.100.7' }); c.ip = '198.51.100.7'
    expect(r.status).toBe(403)
  })
  it('refuses a replayed, old or altered request', async () => {
    const n = { 'x-nonce': 'fixed-nonce-0000001' }
    expect((await c.api('GET', '/me', undefined, n)).status).toBe(200); expect((await c.api('GET', '/me', undefined, n)).json.error).toBe('replayed')
    expect((await c.api('GET', '/me', undefined, { 'x-ts': String(Date.now() - 120_000) })).json.error).toBe('stale_request')
    const h = await c.headers('GET', '/api/staff/me', ''); const r = await kit.app.request('/api/staff/queue', { headers: h })
    expect(r.status).toBe(401)
  })
  it('needs a session as well as a device', async () => { const k = c.cookie; c.cookie = ''; expect((await c.api('GET', '/queue')).json.error).toBe('signed_out'); c.cookie = k })
  it('registers a second device once per code, and revocation ends its access', async () => {
    const m = await office(kit); await m.as('manager')
    const { code } = (await m.api('POST', '/devices/codes', { label: 'Front desk' })).json
    const d = new Client(kit.app, await keys()); d.ip = HOME
    expect((await d.raw('POST', '/api/enrol', { code, publicKey: d.k.publicKey })).status).toBe(403)
    d.ip = '198.51.100.7'; const ok = await d.raw('POST', '/api/enrol', { code, publicKey: d.k.publicKey }); expect(ok.status).toBe(200)
    expect((await d.raw('POST', '/api/enrol', { code, publicKey: d.k.publicKey })).status).toBe(403)
    d.device = ok.json.device; expect((await m.api('POST', `/devices/${d.device}/revoke`)).status).toBe(200)
    expect((await d.api('GET', '/me')).json.error).toBe('device_revoked')
  })
})

describe('records and roles', () => {
  it('hides another counsellor’s student on every route and records the attempt', async () => {
    const id = await other(), before = (await events('access.student')).length
    const tries = [['GET', `/students/${id}`], ['GET', `/students/${id}/stamp`], ['POST', `/students/${id}/messages`, { channel: 'sms', body: 'hi' }], ['POST', `/students/${id}/notes`, { note: 'x' }], ['POST', `/students/${id}/copilot`, { note: 'x' }], ['PATCH', `/students/${id}`, { stage: 'applied' }], ['GET', `/students/${id}/contact`], ['POST', '/demo/student-message', { student: id, channel: 'sms', body: 'x' }]] as const
    for (const [m, p, b] of tries) expect((await c.api(m, p, b)).status, p).toBe(404)
    expect((await events('access.student')).length).toBe(before + tries.length)
  })
  it('keeps the detail routes of other people’s students closed', async () => {
    const [l] = await kit.db.owner((q) => q(`SELECT l.id FROM loops l JOIN students s ON s.id=l.student_id JOIN users u ON u.id=s.owner_id WHERE u.name='Imran Qureshi' LIMIT 1`))
    const [f] = await kit.db.owner((q) => q(`SELECT l.id FROM facts l JOIN students s ON s.id=l.student_id JOIN users u ON u.id=s.owner_id WHERE u.name='Imran Qureshi' LIMIT 1`))
    expect((await c.api('POST', `/loops/${l.id}/close`)).status).toBe(404); if (f) expect((await c.api('DELETE', `/facts/${f.id}`)).status).toBe(404)
  })
  it('stops role escalation and extra fields', async () => {
    expect((await c.api('PATCH', '/me', { role: 'manager' })).status).toBe(403)
    for (const p of ['/overview', '/security', '/audit', '/audit/verify']) expect((await c.api('GET', p)).status, p).toBe(403)
    const [mine] = (await c.api('GET', '/queue')).json.students
    expect((await c.api('PATCH', `/students/${mine.id}`, { tenant_id: crypto.randomUUID() })).status).toBe(400)
    expect((await c.api('PATCH', `/students/${mine.id}`, { owner_id: crypto.randomUUID() })).status).toBe(403)
  })
  it('keeps institutions apart, even for a manager', async () => {
    const b = await office(kit); await b.as('manager'); const [mine] = (await c.api('GET', '/queue')).json.students
    expect((await b.api('GET', `/students/${mine.id}`)).status).toBe(404)
  })
  it('limits a lead to their own team', async () => {
    const l = await office(kit); await l.as('lead')
    const [x] = await kit.db.owner((q) => q(`SELECT s.id FROM students s JOIN teams t ON t.id=s.team_id JOIN devices d ON d.tenant_id=s.tenant_id WHERE d.id=$1 AND t.name='Technology' LIMIT 1`, [l.device]))
    expect((await l.api('GET', `/students/${x.id}`)).status).toBe(404); expect((await l.api('GET', '/overview')).status).toBe(200)
  })
})

describe('contacts and export', () => {
  it('never returns a full number or email on any route, for any role', async () => {
    const m = await office(kit); let all = ''
    for (const role of ['counsellor', 'lead', 'manager']) {
      await m.as(role)
      for (const p of ['/me', '/queue', '/students', '/channels', '/answers', '/overview', '/security', '/audit']) all += (await m.api('GET', p)).text
      for (const s of (await m.api('GET', '/queue')).json.students.slice(0, 5)) all += (await m.api('GET', `/students/${s.id}`)).text
    }
    expect(all.length).toBeGreaterThan(20_000); expect(all).not.toMatch(/\+?9155\d{5,}|55\d{8}/); expect(all).not.toMatch(/@example\.com/); expect(all).not.toMatch(/ciphertext|blind_index|password_hash|public_key/)
  })
  it('refuses to reveal a contact, and sends without showing it', async () => {
    const [mine] = (await c.api('GET', '/queue')).json.students
    expect((await c.api('GET', `/students/${mine.id}/contact`)).json.error).toBe('masked')
    const r = await c.api('POST', `/students/${mine.id}/messages`, { channel: 'whatsapp', body: 'My own number is 98765 43210' })
    expect(r.json.to).toMatch(/••••/); expect((await c.api('GET', `/students/${mine.id}`)).text).toContain('[phone hidden]')
  })
  it('blocks the staff database role from reading encrypted contacts', async () => {
    await expect(kit.db.tx('educrm_app', { role: 'manager' }, (q) => q(`SELECT ciphertext FROM student_contacts`))).rejects.toThrow(/permission denied/)
    await expect(kit.db.tx('educrm_system', {}, (q) => q(`SELECT ciphertext FROM student_contacts`))).rejects.toThrow(/permission denied/)
  })
  it('blocks export and larger pages, and records them', async () => {
    const n = (await events('export.attempt')).length
    for (const p of ['/students?limit=5000', '/students?page=0&size=999', '/students?page=999', '/students/export']) expect([400, 403], p).toContain((await c.api('GET', p)).status)
    expect((await events('export.attempt')).length).toBe(n + 4)
  })
  it('stops one person opening record after record', async () => {
    const m = await office(kit); await m.as('lead')
    await kit.db.owner((q) => q(`INSERT INTO students (tenant_id,team_id,name) SELECT d.tenant_id,t.id,'Extra '||g FROM devices d JOIN teams t ON t.tenant_id=d.tenant_id AND t.name='Management', generate_series(1,90) g WHERE d.id=$1`, [m.device]))
    const ids = await kit.db.owner((q) => q(`SELECT s.id FROM students s JOIN devices d ON d.tenant_id=s.tenant_id WHERE d.id=$1 AND s.name LIKE 'Extra %'`, [m.device]))
    let stopped = 0; for (const { id } of ids) if ((await m.api('GET', `/students/${id}`)).status === 429) stopped++
    expect(stopped).toBe(10)
  }, 60_000)
  it('treats injection text as text', async () => {
    const r = await c.api('GET', `/students?search=${encodeURIComponent("' OR 1=1 --")}`); expect(r.status).toBe(200); expect(r.json.students).toEqual([])
  })
})

describe('access record', () => {
  it('logs every record view, including a repeat', async () => {
    const [mine] = (await c.api('GET', '/queue')).json.students, n = (await events('student.viewed')).length
    await c.api('GET', `/students/${mine.id}`); await c.api('GET', `/students/${mine.id}`); expect((await events('student.viewed')).length).toBe(n + 2)
  })
  it('refuses changes, and detects one forced by the database owner', async () => {
    const m = await office(kit); await m.as('manager'); await m.api('GET', '/queue')
    expect((await m.api('DELETE', '/audit/1')).status).toBe(403); expect((await m.api('GET', '/audit/verify')).json.ok).toBe(true)
    for (const role of ['educrm_app', 'educrm_system'] as const) await expect(kit.db.tx(role, {}, (q) => q(`DELETE FROM audit_log`))).rejects.toThrow(/permission denied/)
    await expect(kit.db.owner((q) => q(`UPDATE audit_log SET actor_name='x'`))).rejects.toThrow(/append-only/)
    await kit.db.owner(async (q) => { await q(`ALTER TABLE audit_log DISABLE TRIGGER audit_guard`); await q(`UPDATE audit_log SET actor_name='x' WHERE seq=2 AND tenant_id=(SELECT tenant_id FROM devices WHERE id=$1)`, [m.device]); await q(`ALTER TABLE audit_log ENABLE TRIGGER audit_guard`) })
    expect((await m.api('GET', '/audit/verify')).json).toMatchObject({ ok: false, brokenAt: 2 })
  })
})

describe('webhooks and public pages', () => {
  it('accepts only signed provider events, once', async () => {
    const { intake } = (await c.api('GET', '/me')).json, [t] = await kit.db.owner((q) => q(`SELECT id FROM tenants WHERE intake_key=$1`, [intake]))
    const raw = JSON.stringify({ id: 'evt-1', body: 'What is the fee?', phone: '5512345678', name: 'Asha' }), ts = Math.floor(Date.now() / 1000)
    const send = (sig: string) => kit.app.request(`/api/hooks/sms/${intake}`, { method: 'POST', body: raw, headers: { 'x-educrm-signature': sig } })
    expect((await send(`t=${ts},v1=${'0'.repeat(64)}`)).status).toBe(401)
    const good = `t=${ts},v1=${createHmac('sha256', hmac('hook', t.id)).update(`${ts}.${raw}`).digest('hex')}`
    expect(await (await send(good)).json()).toEqual({ created: true, repeated: false }); expect(await (await send(good)).json()).toEqual({ created: false, repeated: true })
  })
  it('shows a returning visitor only their new chat', async () => {
    const { intake } = (await c.api('GET', '/me')).json, post = (b: object) => kit.app.request(`/api/public/${intake}/enquiry`, { method: 'POST', body: JSON.stringify(b) })
    await post({ name: 'Asha', phone: '5587654321', message: 'My private question about fees' }); const { visitor } = await (await post({ name: 'Someone', phone: '5587654321', message: 'Hello again' })).json() as any
    const t = await (await kit.app.request('/api/public-chat', { headers: { 'x-visitor': visitor } })).text(); expect(t).toContain('Hello again'); expect(t).not.toContain('private question')
  })
})
