import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { randomBytes } from 'node:crypto'
import { boot, Client, HOME, keys, OFFICE, office, ten, type Kit } from './kit.js'
import { ACTIONS, may, ROUTES, type Action, type Role } from '../server/roles.js'
import { GROUPS } from '../server/roster.js'
import { sha256 } from '../server/crypto.js'
import { newCode } from '../server/seed.js'
import type { Q } from '../server/db.js'
import { ingest } from '../server/gateway.js'
import { take } from '../server/office-ai.js'

let kit: Kit, o: Awaited<ReturnType<typeof ten>>
const who = { name: 'Test', role: 'public', ip: OFFICE }, sys = <T = any,>(fn: (q: Q) => Promise<T>) => kit.db.tx('educrm_system', {}, fn)
beforeAll(async () => { kit = await boot(); o = await ten(kit) })
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })
const role: Record<Role, string> = { counsellor: 'ananya', lead: 'vikram', manager: 'meera' }

describe('roles', () => {
  it('refuses every route that the table does not give to a role, for all three roles', async () => {
    let refused = 0, reached = 0
    for (const r of ['counsellor', 'lead', 'manager'] as Role[]) for (const [name, action] of Object.entries(ROUTES)) {
      if (['POST /logout', 'POST /setup/activate'].includes(name)) continue
      const [method, path] = name.split(' '), res = await o.people[role[r]].api(method, path.replace(':id', crypto.randomUUID()).replace(':key', 'none'), method === 'GET' ? undefined : {})
      if (!may(r, action as Action)) { expect(`${r} ${name} ${res.status} ${res.json?.error}`).toBe(`${r} ${name} 403 role`); refused++ }
      else { expect(res.status, `${r} ${name}: ${res.text}`).not.toBe(500); if (name !== 'PATCH /me') expect(res.json?.error, `${r} ${name}`).not.toBe('role'); reached++ }
    }
    expect(refused).toBeGreaterThan(60); expect(reached).toBeGreaterThan(100)
  })
  it('has a line for each action, and a counsellor has no management action', () => {
    for (const k of ['assign', 'oversee', 'pause', 'approve', 'policy', 'people', 'setup', 'channels', 'ai', 'security'] as Action[]) expect(ACTIONS[k].counsellor).toBeNull()
    for (const k of ['policy', 'people', 'setup', 'channels', 'ai', 'security'] as Action[]) expect(ACTIONS[k].lead).toBeNull()
  })
  it('gives a real institution no role switch, and nobody can change a role', async () => {
    expect((await o.people.ananya.as('manager')).status).toBe(404)
    expect((await o.people.ananya.api('PATCH', '/me', { role: 'manager' })).status).toBe(403)
    const p = (await o.people.meera.api('GET', '/people')).json.people.find((x: any) => x.role === 'counsellor')
    expect((await o.people.meera.api('PATCH', `/people/${p.id}`, { role: 'manager' })).status).toBe(400)
  })
  it('keeps each person to their own records', async () => {
    const mine = async (n: string) => (await o.people[n].api('GET', '/queue')).json
    const a = await mine('ananya'), b = await mine('dev')
    expect((await o.people.dev.api('GET', `/students/${a.students[0].id}`)).status).toBe(404)
    expect((await o.people.pooja.api('GET', `/students/${a.students[0].id}`)).status).toBe(404) // the lead of the other team
    expect((await o.people.vikram.api('GET', `/students/${a.students[0].id}`)).status).toBe(200)
    expect((await o.people.vikram.api('GET', `/students/${b.students[0].id}`)).status).toBe(404)
    expect((await o.people.vikram.api('PATCH', `/students/${a.students[0].id}`, { owner_id: o.users[3].id })).status).toBe(400) // a counsellor of the other team
  })
  it('refuses the same moves inside the database, whatever the route does', async () => {
    const [st] = await kit.db.owner((q) => q(`SELECT id FROM students WHERE owner_id=$1 LIMIT 1`, [o.users[0].id])), as = (r: string, u: any) => ({ tenant: o.tenant, user: u.id, team: u.team_id, role: r })
    await expect(kit.db.tx('educrm_app', as('counsellor', o.users[0]), (q) => q(`UPDATE students SET owner_id=$2 WHERE id=$1`, [st.id, o.users[1].id]))).rejects.toThrow()
    await expect(kit.db.tx('educrm_app', as('lead', o.users[5]), (q) => q(`UPDATE students SET owner_id=$2 WHERE id=$1`, [st.id, o.users[3].id]))).rejects.toThrow()
    await expect(sys((q) => q(`UPDATE students SET owner_id=$2 WHERE id=$1`, [st.id, o.users[7].id]))).rejects.toThrow() // a manager cannot own a student
  })
})

describe('one set of numbers', () => {
  const all = async (c: Client, qs: string) => { const out: any[] = []; let total = 0; for (let page = 0; ; page++) { const r = await c.api('GET', `/students?${qs}&page=${page}`); expect(r.status, r.text).toBe(200); out.push(...r.json.students); total = r.json.total; if (!r.json.more) break } expect(out.length).toBe(total); expect(new Set(out.map((s) => s.id)).size).toBe(total); return out }
  it('opens exactly the students behind every number, for all three roles', async () => {
    let checked = 0
    for (const n of ['ananya', 'vikram', 'meera']) {
      const c = o.people[n], q = (await c.api('GET', '/queue')).json
      for (const g of Object.keys(GROUPS)) { const rows = await all(c, `group=${g}`); if (g in q.counts) expect(`${n} ${g} ${rows.length}`).toBe(`${n} ${g} ${q.counts[g]}`); for (const r of rows) expect(r.because, `${g} needs a reason`).toBeTruthy(); checked++ }
      for (const a of q.alerts) { expect((await all(c, `group=${a.group}`)).length).toBe(a.n); if (a.group !== 'help' && q.alerts.filter((x: any) => x.group !== 'help').indexOf(a) < 3) expect(q.opening).toContain(`${a.n} ${a.text}`) }
      expect((await all(c, 'group=active')).length).toBe(q.total); expect((await all(c, 'group=todo')).length).toBe(q.todo)
      if (n === 'ananya') continue
      const v = (await c.api('GET', '/overview')).json
      expect(v.counts).toEqual(q.counts); expect(v.opening).toBe(q.opening)
      expect((await all(c, 'group=active')).length).toBe(v.totals.active)
      for (const s of v.stages) { expect((await all(c, `stage=${s.stage}`)).length).toBe(s.n); expect((await all(c, `stage=${s.stage}&group=long`)).length).toBe(s.stalled); checked += 2 }
      for (const t of v.team) for (const [k, g] of [['load', 'active'], ['late', 'late'], ['questions', 'unanswered'], ['untouched', 'first'], ['quiet', 'quiet'], ['help', 'help']]) { expect(`${t.name} ${k} ${(await all(c, `owner=${t.id}&group=${g}`)).length}`).toBe(`${t.name} ${k} ${t[k]}`); checked++ }
      for (const t of v.teams) expect((await all(c, `team=${t.id}&group=active`)).length).toBe(t.load)
      for (const t of v.topics) { expect((await all(c, `topic=${t.topic}`)).length).toBe(t.students); expect((await all(c, `topic=${t.topic}&noanswer=1`)).length).toBe(t.unanswerable); checked += 2 }
      for (const x of v.concerns) expect((await all(c, `worry=${encodeURIComponent(x.value)}`)).length).toBe(x.n)
      for (const x of v.sources) expect((await all(c, `source=${encodeURIComponent(x.source)}`)).length).toBe(x.n)
      for (const x of v.programmes) expect((await all(c, `programme=${encodeURIComponent(x.programme)}`)).length).toBe(x.n)
      for (const d of v.decisions) if (d.open) { expect((await all(c, new URLSearchParams(Object.entries(d.open).map(([k, x]) => [k, x === true ? '1' : String(x)])).toString())).length, d.title).toBe(d.n); expect(d.title).toMatch(new RegExp(`\\b${d.n}\\b|most common`)); checked++ }
      expect(v.team.reduce((a: number, t: any) => a + t.load, 0) + v.totals.unassigned).toBe(v.totals.active)
    }
    expect(checked).toBeGreaterThan(150)
  })
  it('agrees between the counsellor, the team lead and the manager about the same counsellor', async () => {
    const own = (await o.people.ananya.api('GET', '/queue')).json.counts, at = async (n: string) => (await o.people[n].api('GET', '/overview')).json.team.find((t: any) => t.id === o.users[0].id)
    for (const n of ['vikram', 'meera']) { const t = await at(n); expect([t.load, t.late, t.questions, t.quiet]).toEqual([own.active, own.late, own.unanswered, own.quiet]) }
  })
})

describe('one owner, one version', () => {
  it('refuses a change made on an old copy, says who changed it, and keeps the other change', async () => {
    const id = (await o.people.ananya.api('GET', '/queue')).json.students[2].id, seen = (await o.people.ananya.api('GET', `/students/${id}`)).json
    expect((await o.people.vikram.api('PATCH', `/students/${id}`, { version: seen.version, escalated: true, escalation_note: 'Checking this myself' })).status).toBe(200)
    const late = await o.people.ananya.api('PATCH', `/students/${id}`, { version: seen.version, stage: 'enrolled' })
    expect(late.status).toBe(409); expect(late.json.error).toBe('conflict'); expect(late.json.message).toContain('Vikram Sethi'); expect(late.json.now.version).toBe(seen.version + 1)
    expect((await o.people.ananya.api('GET', `/students/${id}`)).json.stage).toBe(seen.stage)
    const c = new Client(kit.app, o.people.ananya.k); Object.assign(c, { device: o.people.ananya.device, cookie: o.people.ananya.cookie, ip: o.people.ananya.ip }) // no database, so nothing fills the version in
    expect((await c.api('PATCH', `/students/${id}`, { stage: 'contacted' })).json.error).toBe('version')
  })
  it('lets only one of several counsellors take a waiting student', async () => {
    const id = await sys(async (q) => { await q(`UPDATE tenants SET rules_off=ARRAY['assign'] WHERE id=$1`, [o.tenant]); const r = await ingest(q, o.tenant, { channel: 'walkin', body: 'What is the fee?', mode: 'live', from: { name: 'Wanted Student', phone: '5512345001' }, programme: 'BBA' }, { ...who, tenant: o.tenant }); await q(`UPDATE tenants SET rules_off='{}' WHERE id=$1`, [o.tenant]); return r.student })
    const pool = (await o.people.dev.api('GET', '/pool')).json.students.find((s: any) => s.id === id)
    expect(pool.programme).toBe('BBA'); expect(JSON.stringify(pool)).not.toContain('Wanted')
    const names = ['ananya', 'imran', 'neha', 'dev', 'sana', 'farhan', 'kriti'], rs = await Promise.all(names.map((n) => o.people[n].api('POST', `/pool/${id}/claim`)))
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409, 409, 409, 409, 409, 409]); expect(rs.find((r) => r.status === 409)!.json.error).toBe('taken')
    const won = names[rs.findIndex((r) => r.status === 200)], rec = (await o.people[won].api('GET', `/students/${id}`)).json
    expect(rec.owners).toHaveLength(1); expect(rec.owners[0].to_name.toLowerCase()).toContain(won)
    for (const n of names.filter((x) => x !== won)) expect((await o.people[n].api('GET', `/students/${id}`)).status).toBe(404)
  })
  it('shows a change to the lead and the manager, tells both counsellors about a move, and keeps the history', async () => {
    const st = (await o.people.imran.api('GET', '/queue')).json.students[0], before = await Promise.all(['vikram', 'meera', 'dev'].map(async (n) => (await o.people[n].api('GET', '/pulse')).json))
    await o.people.imran.api('POST', `/students/${st.id}/notes`, { note: 'He will visit on Saturday.', facts: [], questions: [] })
    const after = await Promise.all(['vikram', 'meera', 'dev'].map(async (n) => (await o.people[n].api('GET', '/pulse')).json))
    expect(after[0].stamp).not.toBe(before[0].stamp); expect(after[1].stamp).not.toBe(before[1].stamp)
    expect(after[2].stamp).toBe(before[2].stamp); expect(after[2].changes.some((x: any) => x.student_id === st.id)).toBe(false) // another team learns nothing
    expect((await o.people.vikram.api('PATCH', `/students/${st.id}`, { owner_id: o.users[2].id })).status).toBe(200)
    const [was, now] = await Promise.all(['imran', 'neha'].map(async (n) => (await o.people[n].api('GET', '/pulse')).json.notices))
    expect(was[0].text).toContain(`${st.name} is no longer your student`); expect(was[0].student_id).toBeNull(); expect(now[0].text).toContain(`${st.name} is now your student`)
    const h = (await o.people.neha.api('GET', `/students/${st.id}`)).json.owners; expect([h[0].from_name, h[0].to_name, h[0].by_name]).toEqual(['Imran Qureshi', 'Neha Kulkarni', 'Vikram Sethi'])
  })
  it('does not let a page that only checks for changes keep an empty desk signed in', async () => {
    const c = o.people.kriti, age = () => sys(async (q) => (await q(`SELECT extract(epoch from now()-last_seen_at)::int AS s FROM sessions WHERE user_id=$1`, [o.users[9].id]))[0].s)
    await sys((q) => q(`UPDATE sessions SET last_seen_at=now()-interval '20 minutes' WHERE user_id=$1`, [o.users[9].id]))
    await c.api('GET', '/pulse'); expect(await age()).toBeGreaterThan(1100); await c.api('GET', '/queue'); expect(await age()).toBeLessThan(5)
  })
})

describe('opening an institution', () => {
  const start = async () => { const code = randomBytes(6).toString('hex').toUpperCase(); await sys((q) => q(`INSERT INTO setup_codes (code_hash,expires_at) VALUES ($1,now()+interval '1 hour')`, [sha256(code)])); const c = new Client(kit.app, await keys()); c.db = kit.db; return { c, code, b: { code, institution: 'New Institute', city: 'Pune', name: 'Asha Rane', email: 'asha@new.example', password: 'blue-river-41-stone', publicKey: c.k.publicKey } } }
  it('needs a one-time code, then walks from empty to open, and stays closed until the AI has really answered', async () => {
    const { c, b } = await start()
    expect((await c.raw('POST', '/api/setup/begin', { ...b, code: 'WRONG' })).status).toBe(403)
    expect((await c.raw('POST', '/api/setup/begin', { ...b, password: 'asharane12345' })).json.error).toBe('password')
    const r = await c.raw('POST', '/api/setup/begin', b); expect(r.status, r.text).toBe(200); c.device = r.json.device
    expect((await new Client(kit.app, await keys()).raw('POST', '/api/setup/begin', b)).status).toBe(403) // the code is used up
    let s = (await c.api('GET', '/setup')).json; expect(s.steps).toHaveLength(10); expect(s.open).toBe(false); expect(s.left).toContain('Local AI')
    expect((await c.api('POST', '/setup/activate')).json.error).toBe('not_ready')
    expect((await c.raw('POST', `/api/public/${s.intake}/enquiry`, { name: 'Early Bird', phone: '5512345999', message: 'Hello' })).json.error).toBe('closed')
    const team = (await c.api('POST', '/teams', { name: 'Undergraduate', programmes: ['BBA'] })).json.id
    const lead = (await c.api('POST', '/people', { name: 'Lata Bhat', email: 'lata@new.example', role: 'lead', team_id: team })).json, cs = (await c.api('POST', '/people', { name: 'Ravi Nath', email: 'ravi@new.example', role: 'counsellor', team_id: team, capacity: 5, programmes: ['BBA'], phone: '5500000001' })).json
    const join = async (code: string, ip = OFFICE) => { const x = new Client(kit.app, await keys()); x.ip = ip; x.db = kit.db; const j = await x.raw('POST', '/api/join', { code, password: 'green-hill-72-lamp', publicKey: x.k.publicKey }); x.device = j.json.device ?? ''; return { x, j } }
    expect((await join(cs.code, HOME)).j.status).toBe(403) // not in the office
    const ravi = await join(cs.code); expect(ravi.j.status).toBe(200); expect((await ravi.x.api('GET', '/me')).json.role).toBe('counsellor'); expect((await join(cs.code)).j.status).toBe(403)
    expect((await ravi.x.api('GET', '/setup')).status).toBe(403); await join(lead.code)
    await c.api('PATCH', '/setup', { programmes: ['BBA', 'BCom'], allocation_set: true, channels_set: true, stall: { contacted: 4 } })
    s = (await c.api('GET', '/setup')).json; expect(s.left).toEqual(['Local AI']); expect((await c.api('POST', '/setup/activate')).status).toBe(409)
    expect(JSON.stringify(s)).not.toContain('5500000001')
    // A reset ends the old password and session at once, and the manager never learns the new password.
    const reset = (await c.api('POST', `/people/${cs.id}/invite`, { adds_device: true })).json; expect((await ravi.x.api('GET', '/me')).status).toBe(401); expect((await ravi.x.raw('POST', '/api/login', { email: 'ravi@new.example', password: 'green-hill-72-lamp' })).status).toBe(401); expect((await join(reset.code)).j.status).toBe(200)
    const me = s.people.find((p: any) => p.role === 'manager').id; expect((await c.api('PATCH', `/people/${me}`, { active: false })).json.error).toBe('self')
    // Another institution's manager reaches none of it.
    expect((await o.people.meera.api('PATCH', `/people/${cs.id}`, { capacity: 1 })).status).toBe(404); expect((await o.people.meera.api('PATCH', `/teams/${team}`, { name: 'Mine' })).status).toBe(400)
  })
  it('shares out the students of someone who leaves, so none is left with a closed account', async () => {
    const id = o.users[8].id, n = (await o.people.meera.api('PATCH', `/people/${id}`, { active: false })).json; expect(n.error).toBe('has_students')
    const r = (await o.people.meera.api('PATCH', `/people/${id}`, { active: false, share_out: true })).json; expect(r.moved + r.waiting).toBe(n.students)
    expect(await sys((q) => q(`SELECT 1 AS x FROM students WHERE owner_id=$1 AND stage NOT IN ('enrolled','lost')`, [id]))).toHaveLength(0); expect((await o.people.farhan.api('GET', '/me')).status).toBe(401)
  })
})

describe('the office AI computer', () => {
  const state = { up: true, version: '0.12.0', models: [{ name: 'qwen3.5:4b-q4_K_M', size: 3.3e9 }] }
  const machine = async (label = 'AI computer') => { const x = new Client(kit.app, await keys()); x.device = (await x.raw('POST', '/api/enrol', { code: (await o.people.meera.api('POST', '/devices/codes', { label, kind: 'connector' })).json.code, publicKey: x.k.publicKey })).json.device; return x }
  const raw = JSON.stringify({ summary: 'Asha has a budget.', intent: { level: 'unclear', quote: '' }, facts: [{ field: 'budget', value: '8 lakh', quote: 'Budget is around 8 lakh' }, { field: 'location', value: 'Jaipur', quote: 'Asha from Jaipur' }, { field: 'concern', value: 'Fees', quote: 'worried about the fees' }], open_questions: [], promise: null })
  it('says plainly when no AI is connected, and offers no pretend answer', async () => {
    const st = (await o.people.ananya.api('GET', '/queue')).json.students[0], r = await o.people.ananya.api('POST', '/ai/jobs', { task: 'brief', student: st.id }); expect(r.status).toBe(409); expect(r.json.error).toBe('ai_off')
    expect((await o.people.ananya.api('GET', '/me')).json.ai.connected).toBe(false)
  })
  it('tests the model, does work for a counsellor step by step, and lets nobody else read or answer it', async () => {
    const x = await machine(); expect((await x.raw('POST', '/api/login', { email: o.users[7].email, password: 'x' })).status).toBe(403) // nobody signs in from it
    expect((await o.people.ananya.raw('POST', '/api/connector/next', state)).status).toBe(403); expect((await new Client(kit.app, await keys()).raw('POST', '/api/connector/next', state)).status).toBe(401)
    x.ip = HOME; expect((await x.raw('POST', '/api/connector/next', state)).status).toBe(403); x.ip = OFFICE
    const idle = x.raw('POST', '/api/connector/next', state); await new Promise((r) => setTimeout(r, 300)); expect((await o.people.meera.api('GET', '/ai')).json.state.connected).toBe(true)
    const t = (await o.people.meera.api('POST', '/ai/test')).json, job = (await idle).json.job; expect(job.id).toBe(t.id); expect(job.pack.messages.at(-1).content).toContain('Jaipur')
    expect((await o.people.meera.api('GET', `/ai/jobs/${t.id}`)).json.stage).toBe('generating')
    await x.raw('POST', '/api/connector/progress', { id: t.id, words: 12 }); expect((await o.people.meera.api('GET', `/ai/jobs/${t.id}`)).json.words).toBe(12)
    await x.raw('POST', '/api/connector/done', { id: t.id, raw, ms: 4200 }); expect((await o.people.meera.api('GET', '/ai')).json.state.test).toMatchObject({ ok: true, ms: 4200 })
    const st = (await o.people.ananya.api('GET', '/queue')).json.students[0], j = (await o.people.ananya.api('POST', '/ai/jobs', { task: 'note', student: st.id, note: 'Budget is around 8 lakh. Call me on 98765 43210.' })).json, work = (await x.raw('POST', '/api/connector/next', state)).json.job
    expect(JSON.stringify(work)).not.toMatch(/98765|43210/)
    const other = await machine('Second computer'); expect((await other.raw('POST', '/api/connector/done', { id: j.id, raw, ms: 1 })).status).toBe(404)
    await x.raw('POST', '/api/connector/done', { id: j.id, raw, ms: 900 }); const done = (await o.people.ananya.api('GET', `/ai/jobs/${j.id}`)).json; expect(done.stage).toBe('waiting'); expect(JSON.stringify(done.result)).toContain('8 lakh'); expect(JSON.stringify(done.result)).not.toContain('Jaipur') // not in this note, so it is dropped
    expect((await o.people.imran.api('GET', `/ai/jobs/${j.id}`)).status).toBe(404); expect((await o.people.vikram.api('GET', `/ai/jobs/${j.id}`)).status).toBe(404)
    await o.people.ananya.api('POST', `/ai/jobs/${j.id}/decided`, { decision: 'approved' }); const [row] = await sys((q) => q(`SELECT work,result,stage FROM ai_jobs WHERE id=$1`, [j.id])); expect(row).toEqual({ work: null, result: null, stage: 'saved' })
    expect((await o.people.dev.api('POST', '/ai/jobs', { task: 'brief', student: st.id })).status).toBe(404); expect((await o.people.ananya.api('POST', '/ai/jobs', { task: 'team', ask: 'Who is busy?' })).status).toBe(403)
    expect((await o.people.meera.api('POST', '/setup/activate')).status).toBe(200)
  })
  it('ends work that no computer takes, and never works for a practice office unless the manager lends it', async () => {
    const j = (await o.people.ananya.api('POST', '/ai/jobs', { task: 'day' })).json; await sys((q) => q(`UPDATE ai_jobs SET created_at=now()-interval '1 minute' WHERE id=$1`, [j.id]))
    const r = (await o.people.ananya.api('GET', `/ai/jobs/${j.id}`)).json; expect(r.status).toBe('failed'); expect(r.error).toContain('connector')
    const d = await office(kit); expect((await d.api('GET', '/me')).json.ai).toMatchObject({ connected: true, demo: true, shared: false }); await o.people.meera.api('PATCH', '/setup', { serves_demo: true }); await sys((q) => q(`UPDATE tenants SET ai_seen_at=now() WHERE id=$1`, [o.tenant]))
    expect((await d.api('GET', '/me')).json.ai).toMatchObject({ connected: true, shared: true }); expect((await d.api('PATCH', '/setup', { serves_demo: true })).status).toBe(403)
  })
})

describe('real channels', () => {
  /** A working institution whose students may be contacted, with the outside services played by this function. */
  const live = async (env: Record<string, string>, answer: (url: string, init: any) => any) => {
    await sys((q) => q(`UPDATE tenants SET test_mode=false WHERE id=$1`, [o.tenant])); vi.stubEnv('EDUCRM_INSTITUTION', o.tenant); vi.stubEnv('PUBLIC_URL', 'https://crm.example'); for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v)
    const calls: { url: string; body: string; auth: string }[] = []
    vi.stubGlobal('fetch', async (url: any, init: any = {}) => { calls.push({ url: String(url), body: String(init.body ?? ''), auth: init.headers?.authorization ?? '' }); const a = answer(String(url), init); return new Response(JSON.stringify(a.body ?? a), { status: a.status ?? 200 }) }); return calls
  }
  const W = { WATI_API_HOST: 'https://live-mt-server.wati.io', WATI_API_TOKEN: 'secret-token' }, m = () => o.people.meera
  const at = async (k: string) => (await m().api('GET', '/channels')).json.channels.find((x: any) => x.key === k)
  const hook = (url: string, b: unknown) => kit.app.request(new URL(url).pathname, { method: 'POST', body: JSON.stringify(b), headers: { 'content-type': 'application/json' } })
  it('shows a service as not configured until its settings exist, and refuses to pretend', async () => {
    await live({}, () => ({})); expect((await at('whatsapp')).state).toBe('not_configured'); expect((await at('email')).state).toBe('not_configured')
    const st = (await o.people.ananya.api('GET', '/queue')).json.students[0], n = async () => (await sys((q) => q(`SELECT count(*)::int AS n FROM interactions WHERE student_id=$1`, [st.id])))[0].n, was = await n()
    for (const channel of ['whatsapp', 'call', 'email', 'sms', 'video']) { const r = await o.people.ananya.api('POST', `/students/${st.id}/messages`, { channel, body: 'Hello' }); expect(r.status).toBe(409); expect(r.json.message).toContain('not switched on') }
    expect(await n()).toBe(was) // a refused message leaves no trace that looks like a sent one
  })
  it('takes WATI from configured to live, and shows sent, delivered and failed only when WATI says so', async () => {
    let id = '', fail = false; const calls = await live(W, (url, init) => { if (url.includes('credits')) return { credits: 10 }; if (url.includes('messageTemplates/send')) { id = JSON.parse(init.body).recipients[0].local_message_id; return fail ? { success: false, error: 'Template not found' } : { success: true, recipients: [{ local_message_id: id, errors: [] }] } } return { success: true, message: { id: 'w-55', local_message_id: 'l-55' } } })
    expect((await at('whatsapp')).state).toBe('configured'); await m().api('POST', '/channels/whatsapp/check'); expect((await at('whatsapp')).state).toBe('connected')
    expect((await m().api('POST', '/channels/whatsapp/settings', { live: true })).json.error).toBe('untested'); await m().api('POST', '/channels/whatsapp/settings', { template: 'office_update' })
    const plan = (await m().api('POST', '/channels/whatsapp/test', { to: '5512340000' })).json.plan; expect(plan).toMatchObject({ to: '+915512340000', template: 'office_update' }); expect(calls.filter((c) => c.url.includes('send'))).toHaveLength(0) // only shown so far
    const t = (await m().api('POST', '/channels/whatsapp/test', { to: '5512340000', confirm: true })).json; expect(t.status).toBe('accepted'); expect(t.passed).toBe(false); expect(calls.filter((c) => c.url.includes('send'))).toHaveLength(1)
    const url = (await at('whatsapp')).hook; expect((await hook(url.slice(0, -3) + 'abc', {})).status).toBe(401)
    await hook(url, { eventType: 'templateMessageSent_v2', localMessageId: id, whatsappMessageId: 'wamid.1' }); expect((await at('whatsapp')).state).toBe('tested'); await m().api('POST', '/channels/whatsapp/settings', { live: true }); expect((await at('whatsapp')).state).toBe('live')
    const st = (await o.people.ananya.api('GET', '/queue')).json.students[0], look = async () => (await o.people.ananya.api('GET', `/students/${st.id}`)).json, say = (body: string) => o.people.ananya.api('POST', `/students/${st.id}/messages`, { channel: 'whatsapp', body })
    const r = (await say('Your documents are ready.')).json; expect(r).toMatchObject({ status: 'accepted', provider: 'WATI' }); expect(r.to).toContain('••'); let line = (await look()).timeline.find((x: any) => x.id === r.id); expect(line.body).toContain('Template “office_update”'); expect(line.delivery.status).toBe('accepted')
    await hook(url, { eventType: 'sentMessageDELIVERED_v2', localMessageId: id }); await hook(url, { eventType: 'templateMessageSent_v2', localMessageId: id }); line = (await look()).timeline.find((x: any) => x.id === r.id); expect(line.delivery.status).toBe('delivered') // an older report cannot undo it
    // A reply opens the 24-hour window, so the next message goes out in the counsellor's own words.
    const phone = JSON.parse(calls.findLast((c) => c.url.includes('templates') || c.url.includes('Templates'))!.body).recipients[0].phone_number, inbound = { eventType: 'message', id: 'x1', whatsappMessageId: 'wamid.in1', waId: phone, text: 'Is there a hostel?', type: 'text', senderName: 'Someone' }
    await hook(url, inbound); await hook(url, inbound); const rec = await look(); expect(rec.timeline.filter((x: any) => x.body === 'Is there a hostel?')).toHaveLength(1)
    expect((await say('Yes, there is.')).json.ref).toBe('w-55'); expect(calls.at(-1)!.url).toContain('conversations/messages/text')
    await hook(url, { eventType: 'sessionMessageFailed', id: 'w-55', failedDetail: 'Not a WhatsApp number' }); const f = await look(); expect(f.timeline[0].delivery).toMatchObject({ status: 'failed', error: 'Not a WhatsApp number' }); expect(f.loops.some((l: any) => l.text.startsWith('Send again'))).toBe(true); expect((await o.people.ananya.api('GET', '/pulse')).json.notices[0].text).toContain('did not get through')
    // A refusal at once changes nothing about the student.
    await sys((q) => q(`UPDATE interactions SET at=at-interval '2 days' WHERE student_id=$1`, [st.id])); fail = true; const no = (await say('Are you there?')).json; expect(no.status).toBe('failed'); expect(no.error).toContain('Template not found')
    expect(JSON.stringify([await at('whatsapp'), r, no, f])).not.toContain('secret-token'); expect((await sys((q) => q(`SELECT detail::text AS d FROM audit_log WHERE tenant_id=$1`, [o.tenant]))).some((x: any) => x.d.includes('secret-token'))).toBe(false)
  })
  it('says “not known” when a service does not answer, instead of guessing', async () => {
    await live(W, () => { throw new Error('socket closed') }); const st = (await o.people.ananya.api('GET', '/queue')).json.students[1], r = (await o.people.ananya.api('POST', `/students/${st.id}/messages`, { channel: 'whatsapp', body: 'Hello there' })).json; expect(r.status).toBe('unsure'); expect(r.error).toContain('not known')
  })
  it('rings the counsellor first through Exotel, hides both numbers, and believes only what Exotel itself confirms', async () => {
    let real = 'completed'; const calls = await live({ EXOTEL_ACCOUNT_SID: 'acc', EXOTEL_API_KEY: 'k', EXOTEL_API_TOKEN: 't', EXOTEL_CALLER_ID: '08012345678' }, (url) => (url.includes('connect.json') ? { Call: { Sid: 'call-9', Status: 'in-progress' } } : { Call: { Sid: 'call-9', Status: real } }))
    await sys((q) => q(`INSERT INTO integrations (tenant_id,provider,live,health_ok,tested_at) VALUES ($1,'call',true,true,now())`, [o.tenant])); const st = (await o.people.ananya.api('GET', '/queue')).json.students[0], ring = () => o.people.ananya.api('POST', `/students/${st.id}/messages`, { channel: 'call' })
    const none = (await ring()).json; expect(none.status).toBe('failed'); expect(none.error).toContain('Your own phone number is not set'); await m().api('PATCH', `/people/${o.users[0].id}`, { phone: '5599990000' })
    const r = await ring(); expect(r.json).toMatchObject({ status: 'accepted', ref: 'call-9' }); expect(r.text).not.toMatch(/5599990000/); const sent = new URLSearchParams(calls.findLast((c) => c.url.includes('connect.json'))!.body); expect(sent.get('From')).toBe('+915599990000'); expect(sent.get('StatusCallback')).toContain('https://crm.example/api/hooks/exotel-call/')
    const last = async () => (await o.people.ananya.api('GET', `/students/${st.id}`)).json.timeline.find((x: any) => x.id === r.json.id)
    real = 'busy'; await hook(sent.get('StatusCallback')!, { CallSid: 'call-9', Status: 'completed', ConversationDuration: 300 }); expect((await last()).delivery).toMatchObject({ status: 'failed', error: 'The line was busy.' }) // a forged report does not count
  })
  it('connects Gmail once with a sealed state, sends as that account, and keeps only mail from students', async () => {
    const G = { GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'csec' }, st = (await o.people.ananya.api('GET', '/queue')).json.students[0], name = st.name.toLowerCase().replace(' ', '.')
    const mail = (id: string, from: string, text: string, threadId = 'th-1') => ({ id, threadId, snippet: text, payload: { mimeType: 'text/plain', headers: [{ name: 'From', value: from }, { name: 'Message-ID', value: `<${id}@mail>` }], body: { data: Buffer.from(text).toString('base64url') } } })
    const box: Record<string, any> = { a1: mail('a1', `Student <${name}@example.com>`, 'Can I pay later?\n\nOn Mon, 21 Dec 2026 the office <office@inst.example> wrote:\n> old words'), a2: mail('a2', 'Shop <offers@shop.example>', 'Big sale today', 'other') }
    const calls = await live(G, (url) => url.includes('/token') ? { access_token: 'at', refresh_token: 'refresh-secret', scope: 'https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly' } : url.includes('/profile') ? { emailAddress: 'office@inst.example' } : url.includes('/messages/send') ? { id: 'gm-1', threadId: 'th-1' } : url.includes('/messages?') ? { messages: Object.keys(box).map((id) => ({ id })) } : box[url.match(/messages\/(\w+)/)![1]])
    const url = new URL((await m().api('POST', '/channels/gmail/connect')).json.url), state = url.searchParams.get('state')!; expect(url.host).toBe('accounts.google.com')
    const back = async (s: string) => (await kit.app.request(`/api/oauth/google?code=abc&state=${encodeURIComponent(s)}`)).headers.get('location'); expect(await back('forged')).toContain('refused'); expect(await back(state)).toContain('connected'); expect(await back(state)).toContain('expired')
    const [row] = await sys((q) => q(`SELECT * FROM integrations WHERE tenant_id=$1 AND provider='email'`, [o.tenant])); expect(row.secret).not.toContain('refresh-secret'); expect((await m().api('GET', '/channels')).text).not.toMatch(/refresh-secret|csec/)
    expect((await m().api('POST', '/channels/email/test', { to: 'me@inst.example', confirm: true })).json).toMatchObject({ status: 'accepted', passed: true, ref: 'gm-1' }); await m().api('POST', '/channels/email/settings', { live: true })
    const r = (await o.people.ananya.api('POST', `/students/${st.id}/messages`, { channel: 'email', body: 'Here are the details. ₹11.8 lakh.' })).json; expect(r).toMatchObject({ status: 'accepted', account: 'office@inst.example' }); expect(r.next).toContain('accepted')
    const raw = Buffer.from(JSON.parse(calls.findLast((c) => c.url.includes('/send'))!.body).raw, 'base64url').toString(); expect(raw).toContain(`To: ${name}@example.com`); expect(raw).toContain('From: office@inst.example')
    expect((await m().api('POST', '/channels/gmail/sync')).json).toMatchObject({ read: 2, kept: 1 }); const t = (await o.people.ananya.api('GET', `/students/${st.id}`)).json.timeline; expect(t[0].body).toBe('Can I pay later?'); expect(await sys((q) => q(`SELECT 1 AS x FROM interactions WHERE body LIKE '%Big sale%'`))).toHaveLength(0)
    box.a3 = mail('a3', 'Mail Delivery <mailer-daemon@googlemail.com>', 'Address not found'); await m().api('POST', '/channels/gmail/sync'); expect((await o.people.ananya.api('GET', `/students/${st.id}`)).json.timeline.find((x: any) => x.id === r.id).delivery.status).toBe('failed')
  })
  it('moves a student forward when the signed application form says so, once, and never back', async () => {
    const { hmac } = await import('../server/crypto.js'), { createHmac } = await import('node:crypto'), secret = hmac('form', o.tenant)
    const st = (await kit.db.owner((q) => q(`SELECT id,name FROM students WHERE tenant_id=$1 AND stage='counselling' LIMIT 1`, [o.tenant])))[0], post = (b: object, key = secret) => { const raw = JSON.stringify(b), t = Math.floor(Date.now() / 1000); return kit.app.request(`/api/hooks/application/${o.intake}`, { method: 'POST', body: raw, headers: { 'x-educrm-signature': `t=${t},v1=${createHmac('sha256', key).update(`${t}.${raw}`).digest('hex')}` } }) }
    const b = { id: 'form-1', event: 'started', email: `${st.name.toLowerCase().replace(' ', '.')}@example.com` }; expect((await post(b, 'wrong')).status).toBe(401); expect(await (await post(b)).json()).toMatchObject({ found: true, moved: true }); expect(await (await post(b)).json()).toMatchObject({ repeated: true, moved: false })
    expect((await sys((q) => q(`SELECT stage FROM students WHERE id=$1`, [st.id])))[0].stage).toBe('applied')
  })
})

describe('automations', () => {
  it('tells the lead about a late first reply once, prepares a brochure, passes on when full, and records a failure', async () => {
    const c = await office(kit), t = (await kit.db.owner((q) => q(`SELECT tenant_id AS id FROM devices WHERE id=$1`, [c.device])))[0].id, add = (name: string, phone: string, body: string, programme = 'BBA') => sys((q) => ingest(q, t, { channel: 'webchat', body, mode: 'live', from: { name, phone }, programme }, { ...who, tenant: t }))
    const a = await add('Slow Reply', '5512347001', 'Please send me the brochure'); await sys(async (q) => { await q(`UPDATE students SET created_at=now()-interval '3 hours' WHERE id=$1`, [a.student]); await q(`UPDATE tenants SET swept_at=NULL WHERE id=$1`, [t]) }); await c.as('lead'); await c.api('GET', '/overview')
    const once = async () => (await sys((q) => q(`SELECT count(*)::int AS n FROM notices WHERE tenant_id=$1 AND kind='firstreply'`, [t])))[0].n, first = await once(); expect(first).toBeGreaterThan(0); await sys((q) => q(`UPDATE tenants SET swept_at=NULL WHERE id=$1`, [t])); await c.api('GET', '/overview'); expect(await once()).toBe(first)
    const [s] = await sys((q) => q(`SELECT owner_id FROM students WHERE id=$1`, [a.student])); expect(s.owner_id).toBeTruthy(); const runs = async (key: string) => (await c.api('GET', `/automations/${key}`)).json.runs; expect((await sys((q) => q(`SELECT text FROM loops WHERE student_id=$1 AND kind='promise'`, [a.student])))[0].text).toContain('approved information')
    await sys((q) => q(`UPDATE users SET capacity=0 WHERE tenant_id=$1 AND 'BBA'=ANY(programmes)`, [t])); const b = await add('Passed On', '5512347002', 'Hello'); await c.as('manager'); expect((await runs('redirect'))[0]).toMatchObject({ student_id: b.student }); expect((await runs('dedupe')).length).toBe(0)
  })
})

describe('a test institution made by the server', () => {
  it('needs a one-time setup code, seals with this server’s key, tests its AI by itself and then opens', async () => {
    const code = 'TEST-CODE-TEST-CODE', c = new Client(kit.app, await keys()), make = () => c.raw('POST', '/api/setup/test-institution', { code, institution: 'Self Opening' }); expect((await make()).status).toBe(403)
    await sys((q) => q(`INSERT INTO setup_codes (code_hash,expires_at) VALUES ($1,now()+interval '1 hour')`, [sha256(code)])); const r = (await make()).json; expect(r.people).toHaveLength(10); expect((await make()).status).toBe(403)
    const enrol = async (kind: 'browser' | 'connector') => { const x = new Client(kit.app, await keys()); x.device = (await x.raw('POST', '/api/enrol', { code: await sys((q) => newCode(q, r.tenant, 'This Mac', null, kind)), publicKey: x.k.publicKey })).json.device; return x }
    const ai = await enrol('connector'), up = { up: true, version: '0.40.25', models: [{ name: 'qwen3.5:4b-q4_K_M', size: 1 }] }, job = (await ai.raw('POST', '/api/connector/next', up)).json.job; expect(job.task).toBe('test')
    const open = async () => (await sys((q) => q(`SELECT activated_at IS NOT NULL AS open FROM tenants WHERE id=$1`, [r.tenant])))[0].open; expect(await open()).toBe(false)
    await ai.raw('POST', '/api/connector/done', { id: job.id, ms: 9, raw: JSON.stringify({ summary: 'Asha has a budget.', intent: { level: 'unclear', quote: '' }, facts: [{ field: 'budget', value: '8 lakh', quote: 'Budget is around 8 lakh' }, { field: 'location', value: 'Jaipur', quote: 'Asha from Jaipur' }], open_questions: [], promise: null }) }); expect(await open()).toBe(true)
    const m = await enrol('browser'), who = r.people.find((p: any) => p.role === 'manager'); expect((await m.raw('POST', '/api/login', { email: who.email, password: who.password })).status).toBe(200); expect((await m.api('GET', '/audit/verify')).json.ok).toBe(true)
  })
})

describe('teams and roles that change', () => {
  it('turns a counsellor into a Team Lead and back, shares out the students, and ends old sign-ins', async () => {
    const x = await ten(kit), m = x.people.meera, id = x.users[0].id, own = async () => (await sys((q) => q(`SELECT count(*)::int AS n FROM students WHERE owner_id=$1 AND stage NOT IN ('enrolled','lost')`, [id])))[0].n
    const had = await own(); expect(had).toBeGreaterThan(0); expect((await x.people.ananya.api('GET', '/me')).status).toBe(200)
    const first = await m.api('PATCH', `/people/${id}`, { role: 'lead' }); expect(first.status).toBe(409); expect(first.json).toMatchObject({ error: 'has_students', students: had }); expect(await own()).toBe(had)
    expect((await m.api('PATCH', `/people/${id}`, { role: 'lead', share_out: true })).status).toBe(200); expect(await own()).toBe(0)
    expect((await x.people.ananya.api('GET', '/me')).status).toBe(401)
    expect((await m.api('GET', '/people')).json.people.find((p: any) => p.id === id)).toMatchObject({ role: 'lead', capacity: 0 })
    expect((await m.api('PATCH', `/people/${id}`, { role: 'counsellor', capacity: 25 })).status).toBe(200)
    expect((await m.api('GET', '/people')).json.people.find((p: any) => p.id === id)).toMatchObject({ role: 'counsellor', capacity: 25 })
  })
  it('never changes a manager’s role, and only a manager may change roles', async () => {
    const x = await ten(kit), boss = x.users.find((u: any) => u.role === 'manager')
    expect((await x.people.meera.api('PATCH', `/people/${boss.id}`, { role: 'counsellor' })).status).toBe(400)
    expect((await x.people.vikram.api('PATCH', `/people/${x.users[0].id}`, { role: 'lead' })).status).toBe(403)
  })
  it('shows only the institution’s own programmes, and takes a student who has not chosen one', async () => {
    const x = await ten(kit), m = x.people.meera; await sys((q) => q(`UPDATE tenants SET programmes='{}' WHERE id=$1`, [x.tenant])); expect((await m.api('GET', '/me')).json.programmes).toEqual([])
    const r = await m.api('POST', '/students', { name: 'Undecided Student', phone: '5512340987', programme: '', channel: 'walkin', note: 'Wants to look at every course first.' }); expect(r.status, r.text).toBeLessThan(300)
  })
  it('names the fields that need checking', async () => { const r = await o.people.meera.api('POST', '/people', { name: '', role: 'counsellor' }); expect(r.status).toBe(400); expect(r.json.message).toMatch(/^Check these details: /) })
})

describe('the practice office', () => {
  const until = async (d: any, id: string) => { await sys((q) => q(`UPDATE ai_jobs SET created_at=created_at-interval '10 seconds' WHERE id=$1`, [id])); return (await d.api('GET', `/ai/jobs/${id}`)).json }
  it('opens as the manager', async () => {
    const c = new Client(kit.app, await keys()); c.device = (await c.raw('POST', '/api/demo/start', { publicKey: c.k.publicKey })).json.device; expect((await c.api('GET', '/me')).json.role).toBe('manager')
  })
  it('answers every AI task with a labelled demo answer, and gives none of it to a computer', async () => {
    await sys((q) => q(`UPDATE tenants SET serves_demo=false WHERE id=$1`, [o.tenant])); const d = await office(kit), st = (await d.api('GET', '/queue')).json.students[0].id
    const all = async (tasks: any[]) => { for (const b of tasks) { const j = await d.api('POST', '/ai/jobs', b); expect(j.status, b.task).toBe(200); expect(j.json.where).toBe('demo'); expect((await d.api('GET', `/ai/jobs/${j.json.id}`)).json.status).toBe('running'); expect(await kit.db.tx('educrm_system', {}, (q: any) => take(q, o.tenant, 'x', crypto.randomUUID()))).toBeNull(); const r = await until(d, j.json.id); expect(r.status, b.task).toBe('done'); expect(r.label).toBe('Demo AI'); expect(r.result.engine).toBe('demo'); expect(r.result.text ?? r.result.summary).toMatch(/\w{3}/); expect(JSON.stringify(r.result)).not.toMatch(/undefined|NaN|@example|\+91\s?55\d{8}/) } }
    await all([{ task: 'day' }, { task: 'college', ask: 'Can fees be paid in instalments?' }, { task: 'college', ask: 'Is there a zoo?' }, { task: 'brief', student: st }, { task: 'draft', student: st }, { task: 'ask', student: st, ask: 'What did the father say?' }, { task: 'note', student: st, note: 'Budget is around 8 lakh. Her father is worried about the fees.' }])
    await d.as('manager'); await all([{ task: 'order' }, { task: 'team', ask: 'How many came on Sunday?' }])
    for (const [path, body, look] of [['/ai/test', {}, (x: any) => x.state.test.ok], ['/ai/install', { name: 'qwen3.5:2b-q4_K_M' }, (x: any) => x.state.installed.length === 2], ['/ai/remove', { name: 'qwen3.5:2b-q4_K_M' }, (x: any) => x.state.installed.length === 1]] as const) { const j = await d.api('POST', path, body); expect(j.status, path).toBe(200); expect((await until(d, j.json.id)).status).toBe('done'); expect(look((await d.api('GET', '/ai')).json), path).toBe(true) }
  })
  it('connects, tests and switches on every channel without asking any outside service or keeping a key', async () => {
    const d = await office(kit); await d.as('manager'); const calls: string[] = []; vi.stubGlobal('fetch', async (u: any) => { calls.push(String(u)); throw new Error('outside') })
    for (const c of (await d.api('GET', '/channels')).json.channels.filter((x: any) => x.choices)) {
      expect((await d.api('POST', `/channels/${c.key}/keys`, { via: c.choices[0].id, keys: { X: 'typed-secret' } })).status, c.key).toBe(200); expect((await d.api('POST', `/channels/${c.key}/check`)).json.ok).toBe(true)
      if (c.key === 'whatsapp') await d.api('POST', '/channels/whatsapp/settings', { template: 'hello' })
      const b = c.key === 'video' ? {} : { to: c.key === 'email' ? 'you@practice.example' : '5500012345', ...(c.key === 'call' ? { from: '5500012346' } : {}) }; expect((await d.api('POST', `/channels/${c.key}/test`, b)).json.plan, c.key).toBeTruthy(); expect((await d.api('POST', `/channels/${c.key}/test`, { ...b, confirm: true })).json).toMatchObject({ status: 'simulated', passed: true })
      expect((await d.api('POST', `/channels/${c.key}/settings`, { live: true })).status).toBe(200)
    }
    const now = (await d.api('GET', '/channels')).json; expect(now.channels.filter((x: any) => x.choices).every((x: any) => x.state === 'simulated' && x.live)).toBe(true); expect(JSON.stringify(await sys((q) => q(`SELECT keys,secret FROM integrations WHERE tenant_id=$1`, [now.institution])))).toMatch(/^\[(\{"keys":null,"secret":null\},?)+\]$/); expect(calls).toEqual([])
  })
  it('lets the manager invite, change and close people, and bring in a list', async () => {
    const d = await office(kit); await d.as('manager'); const team = (await d.api('POST', '/teams', { name: 'Evening' })).json.id
    const p = (await d.api('POST', '/people', { name: 'Tara Test', email: 'tara@practice.example', role: 'counsellor', team_id: team })).json; expect(p.code).toBeTruthy(); const at = async () => (await d.api('GET', '/people')).json.people.find((x: any) => x.id === p.id)
    expect((await at()).joined).toBe(false); expect((await d.api('POST', `/people/${p.id}/invite`, { adds_device: true, email: true })).json).toMatchObject({ simulated: true }); expect((await d.api('PATCH', `/people/${p.id}`, { role: 'lead' })).status).toBe(200); expect((await d.api('PATCH', `/people/${p.id}`, { active: false })).status).toBe(200); expect((await at()).active).toBe(false)
    expect((await d.api('POST', '/students/import', { source: 'demo list', rows: [{ name: 'Kiran Shetty', phone: '5510020031', programme: 'BBA' }] })).json.created).toBe(1)
  })
})
