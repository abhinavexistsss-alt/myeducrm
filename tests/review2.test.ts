/** Second independent review. Each test passes only while the hole stays closed. */
import { beforeAll, describe, expect, it } from 'vitest'
import { Hono } from 'hono'
import { boot, office, type Client, type Kit } from './kit.js'
import { scrub } from '../server/privacy.js'

let kit: Kit
beforeAll(async () => { kit = await boot() }, 60_000)
let n = 0
const ip = () => `100.65.${(n >> 8) & 255}.${n++ & 255}`
const pub = async (key: string, b: object) => (await (await kit.app.request(`/api/public/${key}/enquiry`, { method: 'POST', headers: { 'x-test-ip': ip() }, body: JSON.stringify(b) })).json() as any).visitor as string
const chat = async (v: string) => (await kit.app.request('/api/public-chat', { headers: { 'x-visitor': v, 'x-test-ip': ip() } })).text()
const setup = async (role = 'manager') => { const c = await office(kit); if (role !== 'counsellor') await c.as(role); const key = (await c.api('GET', '/me')).json.intake as string; const [t] = await kit.db.owner((q) => q(`SELECT id FROM tenants WHERE intake_key=$1`, [key])); return { c, key, tenant: t.id as string } }
const find = async (c: Client, name: string) => (await c.api('GET', `/students?search=${encodeURIComponent(name)}`)).json.students

describe('public identity', () => {
  it('a reply meant for the student does not go to a stranger who wrote last', async () => {
    const { c, key } = await setup()
    const victim = await pub(key, { name: 'Victim Two', phone: '5571234567', message: 'Is my scholarship approved?' })
    const thief = await pub(key, { name: 'x', phone: '5571234567', message: 'hi' })
    const [s] = await find(c, 'Victim Two')
    await c.api('POST', `/students/${s.id}/messages`, { channel: 'webchat', body: 'Your scholarship case 88 is approved' })
    expect(await chat(thief)).not.toContain('case 88'); expect(victim).toBeTruthy()
  })
  it('a stranger who enquires first with the student’s phone does not receive the student’s email', async () => {
    const { c, key } = await setup()
    await pub(key, { name: 'Early Bird', phone: '5571234568', email: 'zthief@evil.example', message: 'hi' })
    await pub(key, { name: 'Early Bird', phone: '5571234568', email: 'real.student@example.com', message: 'My real enquiry' })
    const [s] = await find(c, 'Early Bird'); const r = await c.api('POST', `/students/${s.id}/messages`, { channel: 'email', body: 'Your offer letter' })
    expect(r.json.to ?? '').not.toMatch(/^z/)
  })
  it('an unconfirmed message does not change the record', async () => {
    const { c, key } = await setup()
    await pub(key, { name: 'Blank Prog', phone: '5571234569', message: 'hello' }); await pub(key, { name: 'x', phone: '5571234569', message: 'I want BBA now' })
    const [s] = await find(c, 'Blank Prog'); expect(s.programme).toBe('')
  })
})

describe('scrubbing', () => {
  for (const t of ['987,654,321 0', '98,765,432 10', '98,765 43,210', '98765    43210', '98765+43210', '98765~43210', '98765•43210'])
    it(`hides ${t}`, () => expect(scrub(t).clean.replace(/\D/g, '')).not.toBe('9876543210'))
  for (const t of ['Visit on 2026-12-29 10:30', 'Marks 85, 90, 78, 92, 88'])
    it(`keeps ordinary text: ${t}`, () => expect(scrub(t).clean).toBe(t))
})

describe('access record', () => {
  it('a truncated record stays broken after the next ordinary request', async () => {
    const { c, tenant } = await setup(); for (let i = 0; i < 3; i++) await c.api('POST', '/devices/codes', { label: `x${i}` })
    const e = (await c.api('GET', '/audit/verify')).json.entries
    await kit.db.owner(async (q) => { await q(`SELECT set_config('app.purging_tenant',$1,true)`, [tenant]); await q(`DELETE FROM audit_log WHERE tenant_id=$1 AND seq>=$2`, [tenant, e - 1]) })
    expect((await c.api('GET', '/audit/verify')).json.ok).toBe(false)
    await c.api('POST', '/devices/codes', { label: 'normal work' })
    expect((await c.api('GET', '/audit/verify')).json.ok).toBe(false)
  })
})

describe('junk and capture', () => {
  const junk = async (key: string, count: number, base: number) => { for (let k = 0; k < count; k++) await pub(key, { name: 'Junk', phone: `56${String(base + k)}`, programme: 'MBA', message: 'hi' }) }
  it('60 junk enquiries cannot push a real unanswered question out of the queue', async () => {
    const { c, key } = await setup('counsellor'); const [s] = await find(c, 'Riya Sharma')
    await c.api('POST', `/students/${s.id}/messages`, { channel: 'sms', body: 'hello' })
    for (const l of (await c.api('GET', `/students/${s.id}`)).json.loops) await c.api('POST', `/loops/${l.id}/close`)
    await c.api('POST', '/demo/student-message', { student: s.id, channel: 'sms', body: 'Is the hostel safe?' })
    const names = async () => (await c.api('GET', '/queue')).json.students.map((x: any) => x.name)
    expect(await names()).toContain('Riya Sharma'); await junk(key, 60, 20000000); expect(await names()).toContain('Riya Sharma')
  }, 60_000)
  it('late follow-ups survive more than 200 open students', async () => {
    const { c, key } = await setup('counsellor'); const real = (await c.api('GET', '/students')).json.students.filter((x: any) => !['enrolled', 'lost'].includes(x.stage)); await junk(key, 450, 30000000)
    for (const s of real) { await c.api('POST', `/students/${s.id}/notes`, { note: 'x', promise: { text: 'Call', due: new Date(Date.now() - 864e5).toISOString() } }); await c.api('POST', `/students/${s.id}/messages`, { channel: 'sms', body: 'hello' }) }
    const got = (await c.api('GET', '/queue')).json.students.map((x: any) => x.id), lost = real.filter((s: any) => !got.includes(s.id)); expect(lost.length).toBe(0)
  }, 60_000)
  it('capture does not reveal whether a colleague already has the number', async () => {
    const { c, tenant } = await setup('counsellor')
    await kit.db.owner((q) => q(`UPDATE sessions SET user_id=(SELECT id FROM users WHERE tenant_id=$1 AND name='Neha Kulkarni') WHERE tenant_id=$1`, [tenant])) // the only one who handles BCom
    const add = async (phone: string, email?: string) => (await c.api('POST', '/students', { name: 'Probe', phone, email, programme: 'BCom', channel: 'call', note: 'x' })).json.visible
    const [v] = await kit.db.owner((q) => q(`SELECT s.name FROM students s JOIN users u ON u.id=s.owner_id WHERE s.tenant_id=$1 AND u.name='Imran Qureshi' LIMIT 1`, [tenant]))
    const fresh = [await add('5577000001'), await add('5577000002')], known = await add('5577000010', `${v.name.toLowerCase().replace(' ', '.')}@example.com`)
    expect(known).toBe(fresh[0])
  })
  it('HOLDS: a lead can take an unassigned student only into their own team', async () => {
    const { c, tenant } = await setup('lead')
    const [x] = await kit.db.owner((q) => q(`UPDATE students SET owner_id=NULL, team_id=NULL WHERE id=(SELECT s.id FROM students s JOIN teams t ON t.id=s.team_id WHERE s.tenant_id=$1 AND t.name='Technology' LIMIT 1) RETURNING id`, [tenant]))
    const [dev] = await kit.db.owner((q) => q(`SELECT id FROM users WHERE tenant_id=$1 AND name='Dev Malhotra'`, [tenant]))
    expect((await c.api('PATCH', `/students/${x.id}`, { owner_id: dev.id })).status).toBe(400)
    const own = (await c.api('GET', '/overview')).json.team[0]; expect((await c.api('PATCH', `/students/${x.id}`, { owner_id: own.id })).status).toBe(200)
  })
  it('a lead cannot see another team’s student whose owner was removed', async () => {
    const { c, tenant } = await setup('lead')
    const [x] = await kit.db.owner((q) => q(`UPDATE students SET owner_id=NULL WHERE id=(SELECT s.id FROM students s JOIN teams t ON t.id=s.team_id WHERE s.tenant_id=$1 AND t.name='Technology' LIMIT 1) RETURNING id`, [tenant]))
    expect((await c.api('GET', `/students/${x.id}`)).status).toBe(404)
  })
  it('HOLDS: errors keep their form when the app is mounted as in node.ts', async () => {
    const r = await new Hono().route('/', kit.app).request('/api/staff/me'); expect([r.status, (await r.json() as any).error]).toEqual([401, 'device_unknown'])
  })
})
