import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { newCode, seedTenant } from '../server/seed.js'
import { boot, Client, keys, office, type Kit } from './kit.js'
import { factsIn, promiseIn, questionsIn } from '../server/insight.js'
import { ground, structureNote } from '../server/ai.js'
import { maskEmail, maskPhone, normalisePhone, scrub } from '../server/privacy.js'
import { open, seal } from '../server/crypto.js'
import { parseWhatsapp } from '../server/gateway.js'

let kit: Kit
beforeAll(async () => { kit = await boot() }, 60_000)
const NOTE = 'Spoke to Riya, wants MBA in Finance. Budget around 10 lakh. Father worried the fee is too high. She asked if instalments are possible. Call back Tuesday after 5'

describe('a student’s journey', () => {
  it('captures, matches, allocates, contacts, moves and follows up', async () => {
    const c = await office(kit); await c.as('manager')
    const add = (name: string, phone: string) => c.api('POST', '/students', { name, phone, programme: 'MBA Finance', city: 'Agra', channel: 'walkin', note: 'Can I pay the fee in instalments?' })
    const a = await add('Asha Roy', '55123 45678'); expect(a.json.created).toBe(true)
    const again = await add('Asha R', '+91 5512345678'); expect(again.json.created).toBe(false)
    const { students } = (await c.api('GET', '/students?search=Asha')).json; expect(students).toHaveLength(1)
    const id = students[0].id; let s = (await c.api('GET', `/students/${id}`)).json
    expect(s.owner).toBeTruthy(); expect(s.allocation_reason).toMatch(/handles MBA/); expect(s.loops[0]).toMatchObject({ kind: 'question', topic: 'instalments' })
    expect((await c.api('POST', `/students/${id}/messages`, { channel: 'whatsapp', body: 'Yes, in two parts.', closes: s.loops.map((l: any) => l.id) })).status).toBe(200)
    await c.api('POST', `/students/${id}/notes`, { note: NOTE, facts: [{ field: 'budget', value: '10 lakh', basis: 'stated', quote: 'Budget around 10 lakh' }], promise: { text: 'Call Asha', due: new Date(Date.now() + 864e5).toISOString() } })
    await c.api('PATCH', `/students/${id}`, { stage: 'applied' }); s = (await c.api('GET', `/students/${id}`)).json
    expect(s.stage).toBe('applied'); expect(s.loops).toHaveLength(1); expect(s.loops[0].kind).toBe('promise'); expect(s.facts.find((f: any) => f.field === 'budget').approved_by).toBe('Meera Iyer')
  })
  it('keeps all seven channels on one timeline, web chat both ways', async () => {
    const c = await office(kit), q = (await c.api('GET', '/queue')).json.students, riya = q.find((s: any) => s.name === 'Riya Sharma')
    const t = (await c.api('GET', `/students/${riya.id}`)).json.timeline.map((i: any) => i.channel)
    for (const ch of ['call', 'whatsapp', 'sms', 'email', 'webchat', 'video', 'walkin']) expect(t).toContain(ch)
    await c.api('POST', '/demo/student-message', { student: riya.id, channel: 'whatsapp', body: 'Is the hostel safe?' })
    expect((await c.api('GET', `/students/${riya.id}`)).json.loops.some((l: any) => l.topic === 'hostel')).toBe(true)
  })
  it('answers once and offers it to every student who asked', async () => {
    const c = await office(kit); await c.as('manager')
    const top = (await c.api('GET', '/overview')).json.topics.find((t: any) => t.topic === 'instalments'); expect(top.unanswerable).toBeGreaterThan(3)
    expect((await c.api('POST', '/answers', { topic: 'instalments', title: 'Paying in parts', body: 'Fees can be paid in four parts.' })).json.waiting).toBe(top.students)
    await c.as('counsellor'); const riya = (await c.api('GET', '/queue')).json.students.find((s: any) => s.name === 'Riya Sharma')
    expect((await c.api('GET', `/students/${riya.id}`)).json.answers.some((a: any) => a.topic === 'instalments')).toBe(true)
  })
  it('lets a lead move a student within the team only', async () => {
    const c = await office(kit); await c.as('lead'); const o = (await c.api('GET', '/overview')).json; expect(o.team).toHaveLength(3)
    const st = (await c.api('GET', '/students?view=escalated')).json.students[0]; const to = o.team.find((x: any) => x.name !== st.owner)
    expect((await c.api('PATCH', `/students/${st.id}`, { owner_id: to.id })).status).toBe(200)
    const [out] = await kit.db.owner((q) => q(`SELECT u.id FROM users u JOIN devices d ON d.tenant_id=u.tenant_id WHERE d.id=$1 AND u.name='Dev Malhotra'`, [c.device])); expect((await c.api('PATCH', `/students/${st.id}`, { owner_id: out.id })).status).toBe(400)
  })
})

describe('a real institution', () => {
  it('registers its first device with a code, then signs in with a password', async () => {
    const passwords: Record<string, string> = {}
    const code = await kit.db.tx('educrm_system', {}, async (q) => { const s = await seedTenant(q, { sandbox: false, passwords }); await q(`INSERT INTO networks (tenant_id,label,cidr) VALUES ($1,'Office','198.51.100.0/24')`, [s.tenant]); return newCode(q, s.tenant, 'First', null) })
    const c = new Client(kit.app, await keys()); c.device = (await c.raw('POST', '/api/enrol', { code, publicKey: c.k.publicKey })).json.device
    expect((await c.api('GET', '/me')).json.error).toBe('signed_out'); expect((await c.raw('POST', '/api/login', { email: 'meera@kaveri.example', password: 'wrong' })).status).toBe(401)
    expect((await c.raw('POST', '/api/login', { email: 'meera@kaveri.example', password: passwords['meera@kaveri.example'] })).status).toBe(200)
    expect((await c.api('GET', '/me')).json).toMatchObject({ role: 'manager', sandbox: false }); expect((await c.as('counsellor')).status).toBe(404)
  })
})

describe('copilot', () => {
  afterEach(() => { delete process.env.OLLAMA_URL; vi.unstubAllGlobals() })
  const reply = (o: object) => vi.stubGlobal('fetch', vi.fn(async (_u: string, _i: any) => new Response(JSON.stringify({ message: { content: JSON.stringify(o) } }))))
  it('reads a note without any model', async () => {
    const d = await structureNote(NOTE); expect(d.engine).toBe('rules'); expect(d.facts.map((f) => f.field)).toEqual(expect.arrayContaining(['programme', 'budget', 'concern'])); expect(d.questions[0].topic).toBe('instalments'); expect(d.promise?.quote).toMatch(/Tuesday/)
  })
  it('drops anything the model cannot quote from the note', () => {
    const g = ground({ summary: 's', intent: { level: 'unclear', quote: '' }, promise: null, open_questions: [], facts: [{ field: 'budget', value: '10 lakh', quote: 'Budget around 10 lakh' }, { field: 'location', value: 'Goa', quote: 'She lives in Goa' }] }, NOTE); expect(g.facts).toHaveLength(1); expect(g.discarded).toBe(1)
  })
  it('never sends contacts to the model, and carries on when it is down', async () => {
    process.env.OLLAMA_URL = 'http://localhost:1'; reply({ summary: 'ok', intent: { level: 'unclear', quote: '' }, facts: [], open_questions: [], promise: null })
    expect((await structureNote('Number is 98765 43210, mail a.b@x.com')).engine).toBe('local-model')
    const sent = (fetch as any).mock.calls[0][1].body; expect(sent).not.toMatch(/98765|a\.b@x/)
    vi.stubGlobal('fetch', async () => { throw new Error('down') }); expect(await structureNote(NOTE)).toMatchObject({ engine: 'rules', fallback: 'The local model is unavailable' })
  })
})

describe('building blocks', () => {
  it('masks and scrubs contacts in the ways people write them', () => {
    expect(normalisePhone('098765-43210')).toBe('+919876543210'); expect(maskPhone('+919876543210')).toBe('+91 ••••• ••210'); expect(maskEmail('riya@example.com')).toBe('r•••@e•••.com')
    for (const t of ['9876543210', '+91 98765 43210', '98765-43210', '(98765) 43210', '９８７６５４３２１０']) expect(scrub(`call ${t} now`).clean).toBe(t[0] === '(' ? 'call ([phone hidden] now' : 'call [phone hidden] now')
    expect(scrub('Fee is ₹11,80,000 for 2027, budget 10 lakh').clean).toBe('Fee is ₹11,80,000 for 2027, budget 10 lakh')
  })
  it('opens a contact only for the student it was sealed for', () => { const x = seal('+919876543210', 'a'); expect(open(x, 'a')).toBe('+919876543210'); expect(() => open(x, 'b')).toThrow() })
  it('reads Indian-time follow-ups', () => expect(promiseIn('Call back Tuesday after 5', new Date('2026-12-27T10:00:00Z'))?.due).toBe('2026-12-29T11:30:00.000Z'))
  it('finds questions and facts', () => { expect(questionsIn('Thanks. Is the hostel safe?')[0].topic).toBe('hostel'); expect(factsIn('My budget is around ₹10 lakh')[0]).toMatchObject({ field: 'budget', value: '₹10 lakh' }) })
  it('reads Meta’s webhook format', () => expect(parseWhatsapp({ entry: [{ changes: [{ value: { contacts: [{ wa_id: '919876543210', profile: { name: 'A' } }], messages: [{ id: 'w1', from: '919876543210', type: 'text', text: { body: 'hi' } }] } }] }] })[0]).toMatchObject({ channel: 'whatsapp', externalId: 'w1', from: { name: 'A' } }))
})
