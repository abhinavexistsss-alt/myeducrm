/** What the fifth review proved. Each of these was a fault when it was found. */
import { createHmac } from 'node:crypto'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { boot, Client, keys, OFFICE, office, ten, type Kit } from './kit.js'
import type { Q } from '../server/db.js'
import { ingest } from '../server/gateway.js'

let kit: Kit, o: Awaited<ReturnType<typeof ten>>, other: Awaited<ReturnType<typeof ten>>
const sys = <T = any,>(fn: (q: Q) => Promise<T>) => kit.db.tx('educrm_system', {}, fn)
const WATI = { WATI_API_HOST: 'https://live-mt-server.wati.io', WATI_API_TOKEN: 'tok' }, EXO = { EXOTEL_ACCOUNT_SID: 'acc', EXOTEL_API_KEY: 'k', EXOTEL_API_TOKEN: 't', EXOTEL_CALLER_ID: '08012345678' }, TEAMS = { TEAMS_TENANT_ID: 'a', TEAMS_CLIENT_ID: 'b', TEAMS_CLIENT_SECRET: 'c', TEAMS_ORGANISER_ID: 'd' }
/** A real institution, with the outside services played by this function. */
const live = (env: Record<string, string>, answer: (url: string, init: any) => any) => {
  vi.stubEnv('EDUCRM_INSTITUTION', o.tenant); vi.stubEnv('PUBLIC_URL', 'https://crm.example'); for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: any, init: any = {}) => { const a = await answer(String(url), init); return new Response(JSON.stringify(a.body ?? a), { status: a.status ?? 200 }) })
}
const an = () => o.people.ananya, me = () => o.people.meera, mine = async (n = 0) => (await an().api('GET', '/queue')).json.students[n]
const hook = async (k: string, b: unknown, env = {}) => { const url = (await me().api('GET', '/channels')).json.channels.find((x: any) => x.key === k).hook; return kit.app.request(new URL(url).pathname, { method: 'POST', body: JSON.stringify(b), headers: { 'content-type': 'application/json' }, ...env }) }
beforeAll(async () => {
  kit = await boot(); o = await ten(kit); other = await ten(kit)
  await sys((q) => q(`UPDATE tenants SET test_mode=false WHERE id=$1`, [o.tenant]))
  await sys((q) => q(`INSERT INTO integrations (tenant_id,provider,live,health_ok,tested_at,settings) SELECT $1,x,true,true,now(),'{"template":"t"}' FROM unnest(ARRAY['whatsapp','video','call']) x`, [o.tenant]))
})
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

describe('sending', () => {
  it('keeps the provider’s answer when the student moves to a colleague while it is on its way', async () => {
    const st = await mine(), to = o.users.find((u: any) => u.name.startsWith('Farhan'))!
    live(WATI, async (_u, i) => { const { version } = (await me().api('GET', `/students/${st.id}`)).json; expect((await me().api('POST', '/team/move', { students: [st.id], to: to.id, versions: { [st.id]: version } })).status).toBe(200); return { success: true, recipients: [{ local_message_id: JSON.parse(i.body).recipients[0].local_message_id, errors: [] }] } })
    const r = await an().api('POST', `/students/${st.id}/messages`, { channel: 'whatsapp', body: 'I will call you tomorrow at 5 pm.' }); expect(r.status).toBe(200); expect(r.json.status).toBe('accepted')
    const s = (await me().api('GET', `/students/${st.id}`)).json; expect(s.timeline.find((x: any) => x.id === r.json.id).delivery.status).toBe('accepted'); expect(s.loops.some((l: any) => l.kind === 'promise' && /call/i.test(l.text))).toBe(true) // the promise goes with the student
  })
  it('hides a phone number that a provider repeats in its own error', async () => {
    live(WATI, () => ({ success: false, error: 'Invalid WhatsApp number 915520043805' })); const st = await mine(), r = await an().api('POST', `/students/${st.id}/messages`, { channel: 'whatsapp', body: 'Hello' })
    expect(r.json.status).toBe('failed'); expect(r.json.error).toContain('Invalid WhatsApp number'); expect(r.text).not.toContain('5520043805'); expect((await an().api('GET', `/students/${st.id}`)).text).not.toContain('5520043805')
  })
  it('makes a Teams meeting that starts now, and hears when its link did not arrive', async () => {
    let id = '', starts = ''; live({ ...WATI, ...TEAMS }, (u, i) => u.includes('oauth2') ? { access_token: 'x' } : u.includes('onlineMeetings') ? (starts = JSON.parse(i.body).startDateTime, { id: 'm1', joinWebUrl: 'https://teams.example/j' }) : (id = JSON.parse(i.body).recipients[0].local_message_id, { success: true, recipients: [{ local_message_id: id, errors: [] }] }))
    const t = await me().api('POST', '/channels/video/test', { confirm: true }); expect(t.json).toMatchObject({ status: 'accepted', passed: true }); expect(Math.abs(+new Date(starts) - Date.now() - 300_000)).toBeLessThan(20_000)
    const st = await mine(), r = await an().api('POST', `/students/${st.id}/messages`, { channel: 'video', body: 'Video session' }); expect(r.json.status).toBe('accepted')
    expect(await (await hook('whatsapp', { eventType: 'templateMessageFailed', localMessageId: id, failedDetail: 'Not on WhatsApp' })).json()).toEqual({ received: 1 })
    expect((await an().api('GET', `/students/${st.id}`)).json.timeline.find((x: any) => x.id === r.json.id).delivery).toMatchObject({ status: 'failed', error: 'Not on WhatsApp' }); expect((await an().api('GET', '/pulse')).json.notices[0].text).toContain('did not get through')
  })
  it('never calls an unanswered call delivered, and ignores a repeated report', async () => {
    let details: any; live(EXO, (u) => u.includes('connect.json') ? { Call: { Sid: 'c-1' } } : { Call: { Sid: 'c-1', Status: 'completed', ...(details ? { Details: details } : {}) } }); await me().api('PATCH', `/people/${o.users[0].id}`, { phone: '5599990000' })
    const st = await mine(), r = (await an().api('POST', `/students/${st.id}/messages`, { channel: 'call' })).json, seen = async () => (await an().api('GET', `/students/${st.id}`)).json.timeline.find((x: any) => x.id === r.id).delivery.status
    await hook('call', { CallSid: 'c-1', EventType: 'answered' }); expect(await seen()).toBe('sent'); details = { ConversationDuration: 0 }; await hook('call', { CallSid: 'c-1', ConversationDuration: 300 }); expect(await seen()).toBe('failed') // Exotel's own record wins over the report
    await sys((q) => q(`UPDATE deliveries SET status='delivered' WHERE interaction_id=$1`, [r.id])); await sys((q) => q(`UPDATE students SET last_outbound_at=now()-interval '9 days' WHERE id=$1`, [st.id])); details = { ConversationDuration: 60 }; await hook('call', { CallSid: 'c-1', ConversationDuration: 60 })
    expect((await sys((q) => q(`SELECT last_outbound_at<now()-interval '8 days' AS old FROM students WHERE id=$1`, [st.id])))[0].old).toBe(true)
  })
  it('takes a WhatsApp Cloud report only for its own number and its own institution', async () => {
    vi.stubEnv('WHATSAPP_APP_SECRET', 'meta'); vi.stubEnv('WHATSAPP_PHONE_NUMBER_ID', 'ours'); vi.stubEnv('WHATSAPP_VERIFY_TOKEN', 'v'); vi.stubEnv('EDUCRM_INSTITUTION', o.tenant)
    const post = (key: string, number: string, id: string) => { const raw = JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: number }, messages: [{ id, from: '915500099001', type: 'text', text: { body: 'Is there a hostel?' } }] } }] }] }); return kit.app.request(`/api/hooks/whatsapp/${key}`, { method: 'POST', body: raw, headers: { 'x-hub-signature-256': `sha256=${createHmac('sha256', 'meta').update(raw).digest('hex')}` } }) }
    expect((await post(other.intake, 'ours', 'w1')).status).toBe(401); expect(await (await post(o.intake, 'theirs', 'w2')).json()).toEqual({ received: 0 }); expect(await (await post(o.intake, 'ours', 'w3')).json()).toEqual({ received: 1 })
    expect(await (await kit.app.request(`/api/hooks/whatsapp/${o.intake}?hub.verify_token=v&hub.challenge=77`)).text()).toBe('77') // Meta checks the same address that it later writes to
  })
})

describe('records and counts', () => {
  it('puts a returning student on the waiting list when their counsellor has left', async () => {
    const p = other.people, dev = other.users.find((u: any) => u.name.startsWith('Dev'))!, boss = p.meera, st = (await p.dev.api('GET', '/queue')).json.students[0], v = async () => (await boss.api('GET', `/students/${st.id}`)).json.version
    expect((await boss.api('PATCH', `/students/${st.id}`, { version: await v(), stage: 'lost', lost_reason: 'Chose another college' })).status).toBe(200); expect((await boss.api('PATCH', `/people/${dev.id}`, { active: false, share_out: true })).status).toBe(200)
    expect((await boss.api('PATCH', `/students/${st.id}`, { version: await v(), stage: 'counselling' })).status).toBe(200); expect((await boss.api('GET', `/students/${st.id}`)).json.owner_id).toBeNull(); expect((await boss.api('GET', '/students?group=unassigned')).json.students.some((x: any) => x.id === st.id)).toBe(true)
  })
  it('counts and lists every timed promise, waiting student and automation run', async () => {
    const c = await office(kit), t = (await kit.db.owner((q) => q(`SELECT tenant_id AS id FROM devices WHERE id=$1`, [c.device])))[0].id, add = (i: number) => sys((q) => ingest(q, t, { channel: 'webchat', body: 'What are the fees?', mode: 'live', from: { name: `New ${i}`, phone: `55123${String(48000 + i)}` }, programme: 'MBA' }, { tenant: t, name: 'Test', role: 'public', ip: OFFICE }))
    const ids: string[] = []; for (let i = 0; i < 31; i++) ids.push((await add(i)).student); const [u] = (await sys((q) => q(`SELECT u.id FROM users u WHERE tenant_id=$1 AND role='counsellor' AND name LIKE 'Ananya%'`, [t])))
    await sys(async (q) => { await q(`UPDATE users SET capacity=200 WHERE id=$1`, [u.id]); await q(`UPDATE students SET owner_id=$2, created_at=now() WHERE id=ANY($1::uuid[])`, [ids, u.id]) })
    const calm = (await c.api('GET', '/queue')).json, far = (await sys((q) => q(`SELECT s.id FROM students s WHERE s.owner_id=$1 AND s.stage='enrolled' LIMIT 1`, [u.id])))[0]; const [quiet] = far ? await sys((q) => q(`UPDATE students SET stage='applied', last_inbound_at=now()-interval '1 hour', last_outbound_at=now() WHERE id=$1 RETURNING id`, [far.id])) : [calm.students.at(-1)]
    await kit.db.owner((q) => q(`DELETE FROM loops WHERE student_id=$1`, [quiet.id])); await kit.db.owner((q) => q(`INSERT INTO loops (tenant_id,student_id,kind,text,due_at) VALUES ($1,$2,'promise','Call at the agreed time',now()+interval '2 hours')`, [t, quiet.id]))
    const day = (await c.api('GET', '/queue')).json; expect(day.plan.some((x: any) => x.id === quiet.id)).toBe(true); expect(day.planned.ahead).toBeGreaterThan(0)
    await sys((q) => q(`UPDATE students SET owner_id=NULL WHERE id=ANY($1::uuid[])`, [ids])); const n = (await c.api('GET', '/queue')).json.pool, one = (await c.api('GET', '/pool')).json, two = (await c.api('GET', '/pool?page=1')).json; expect(one.total).toBe(n); expect(n).toBeGreaterThan(20); expect(new Set([...one.students, ...two.students].map((x: any) => x.id)).size).toBe(Math.min(n, 40))
    await c.as('manager'); const rule = (await c.api('GET', '/automations')).json.rules.toSorted((a: any, b: any) => b.runs - a.runs)[0], h = (await c.api('GET', `/automations/${rule.key}`)).json; expect(h.total).toBe(rule.runs)
  })
  it('takes a private note away from a Team Lead when the student leaves the team', async () => {
    const st = await mine(), lead = o.people.vikram, words = 'Father lost his job, private', to = o.users.find((u: any) => u.name.startsWith('Sana'))!; await an().api('PATCH', `/students/${st.id}`, { version: st.version ?? (await an().api('GET', `/students/${st.id}`)).json.version, escalated: true, escalation_note: words })
    expect((await lead.api('GET', '/pulse')).text).toContain(words); const { version } = (await me().api('GET', `/students/${st.id}`)).json; expect((await me().api('POST', '/team/move', { students: [st.id], to: to.id, versions: { [st.id]: version } })).status).toBe(200); expect((await lead.api('GET', '/pulse')).text).not.toContain(words)
  })
})

describe('honest history and AI work', () => {
  it('names only people who were really told, and warns the manager when a team has no Team Lead', async () => {
    const c = other.people, t = other.tenant, a = await sys((q) => ingest(q, t, { channel: 'webchat', body: 'What are the fees?', mode: 'live', from: { name: 'Late Reply', phone: '5512349911' }, programme: 'MBA' }, { tenant: t, name: 'Test', role: 'public', ip: OFFICE }))
    await sys(async (q) => { await q(`UPDATE users SET active=false WHERE tenant_id=$1 AND role='lead'`, [t]); await q(`UPDATE students SET created_at=now()-interval '3 hours' WHERE id=$1`, [a.student]); await q(`UPDATE tenants SET swept_at=NULL WHERE id=$1`, [t]) }); await c.meera.api('GET', '/queue')
    const [run] = await sys((q) => q(`SELECT text FROM automation_runs WHERE tenant_id=$1 AND key='firstreply' AND student_id=$2`, [t, a.student])); expect(run.text).toContain('Told the manager'); expect((await sys((q) => q(`SELECT count(*)::int AS n FROM notices n JOIN users u ON u.id=n.user_id WHERE n.tenant_id=$1 AND n.kind='firstreply' AND u.role='manager'`, [t])))[0].n).toBeGreaterThan(0)
    await sys((q) => q(`UPDATE students SET owner_id=NULL WHERE id=$1`, [a.student])); await kit.db.owner((q) => q(`DELETE FROM automation_runs WHERE student_id=$1 AND key='notify'`, [a.student])); expect((await c.ananya.api('POST', `/pool/${a.student}/claim`)).status).toBe(200)
    expect(await sys((q) => q(`SELECT text FROM automation_runs WHERE student_id=$1 AND key='notify'`, [a.student]))).toHaveLength(0) // who takes a student does not need to be told
  })
  it('lets only the computer that was given the work finish it, even when both have the same name', async () => {
    const add = async (x: typeof o) => { const m = new Client(kit.app, await keys()); m.device = (await m.raw('POST', '/api/enrol', { code: (await x.people.meera.api('POST', '/devices/codes', { label: 'AI computer', kind: 'connector' })).json.code, publicKey: m.k.publicKey })).json.device; return m }
    const one = await add(o), two = await add(o), up = { up: true, version: '0.40.25', models: [{ name: 'qwen3.5:4b-q4_K_M', size: 1 }] }; await sys((q) => q(`UPDATE tenants SET ai_state=$2, ai_seen_at=now() WHERE id=$1`, [o.tenant, JSON.stringify({ ...up, machine: 'AI computer' })]))
    const j = (await an().api('POST', '/ai/jobs', { task: 'day' })).json; expect((await one.raw('POST', '/api/connector/next', up)).json.job.id).toBe(j.id); expect((await two.raw('POST', '/api/connector/done', { id: j.id, error: 'down' })).status).toBe(404); expect((await one.raw('POST', '/api/connector/done', { id: j.id, error: 'down' })).status).toBe(200)
  })
})
