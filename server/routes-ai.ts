/** Every use of a model: who may ask, what it may read, how the work is shown, and the connection to the institution's own AI computer. */
import { z } from 'zod'
import { asRole } from './db.js'
import { Blocked, text, uuid, type C, type Shared, type User } from './http.js'
import { may } from './roles.js'
import { STAGE, answer, items, search, teamAnswer, teamItems, type Team } from './assist.js'
import { cleanQuestion, finish, redeem, run, ticket, without, type Job } from './copilot.js'
import { DEFAULT_MODEL, why, type Item } from './ai.js'
import { MODELS } from './models.js'
import { aiState, complete, read, start, take } from './office-ai.js'
import { figures } from './routes-team.js'
import { syncMail } from './routes-channels.js'
import { GROUPS, isActive, where, type Member } from './roster.js'

export function aiRoutes(k: Shared) {
  const { route, tx, system, settings, body, limit, mustSee, mayOpen, record, roster, app } = k
  const bound = (c: C) => { const u = c.get('user'); return `${u.id}:${u.session}` }
  const mayDevice = async (c: C) => { if (!c.get('user').sandbox && !(await tx(c, settings)).deviceAi) throw new Blocked(403, 'role', 'Your manager has not allowed models on personal computers.') }
  const CopilotBody = z.union([z.strictObject({ note: text(6000), device: z.boolean().optional(), quick: z.literal(true).optional() }), z.strictObject({ ask: text(300), device: z.boolean().optional(), quick: z.literal(true).optional() })])
  /** Permission is settled first. The model then receives numbered text this person may already read, without contacts, and has no tools or database. */
  route('POST /students/:id/copilot', async (c) => {
    const b = CopilotBody.parse(body(c)), u = c.get('user')
    await limit(`ai:${u.id}`, 20, 60)
    if (b.device) await mayDevice(c)
    const { rec, model } = await tx(c, async (q, log) => {
      const st = await mustSee(c, q, c.req.param('id')!), set = await settings(q)
      await mayOpen(c, q, st)
      await log({ action: 'copilot.used', student: st.id, detail: { task: 'note' in b ? 'note' : 'ask', where: 'quick' in b && b.quick ? 'rules' : b.device ? 'device' : 'office' } })
      return { rec: 'note' in b ? null : await record(q, st, set), model: set.model }
    })
    const job: Job = 'note' in b ? { task: 'note', text: cleanQuestion(b.note) } : { task: 'ask', text: cleanQuestion(b.ask), items: items(rec!), about: 'student' }
    if (job.task === 'ask') { const known = answer(job.text, rec!); if (known) return c.json({ ...known, engine: 'rules', known: true }) }
    // Fixed rules, at once. The page says that this is not AI, and says whether they really knew the answer.
    if ('quick' in b && b.quick) return c.json(job.task === 'ask' ? { ...search(job.text, rec!), engine: 'rules', known: false } : without(job))
    if (b.device) return c.json(ticket(job, bound(c)))
    if (process.env.OLLAMA_URL) try { return c.json(await run(job, model, u.id)) } catch (e) { const x = without(job, e); if (x) return c.json(x); if (job.task === 'ask') return c.json({ ...search(job.text, rec!), engine: 'rules', fallback: why(e) }) }
    return c.json(job.task === 'note' ? without(job) : { ...search(job.text, rec!), engine: 'rules' })
  })
  /** Takes back an answer from a model on the counsellor's own computer, and checks it here against the original text. */
  route('POST /copilot/finish', async (c) => {
    await limit(`ai:${c.get('user').id}`, 20, 60)
    const b = z.strictObject({ ticket: z.string().max(60_000), raw: z.string().max(12_000), model: z.string().max(60), ms: z.number().min(0).max(600_000) }).parse(body(c)), job = redeem(b.ticket, bound(c))
    if (!job) throw new Blocked(400, 'ticket', 'This request to the copilot has expired. Ask again.')
    try { return c.json(finish(job, b.raw, b.model, b.ms)) } catch { return c.json(without(job) ?? { found: false, text: 'The model’s answer could not be checked, so it was dropped. Ask again, or look in the timeline.', list: [], points: [], engine: 'rules' }) }
  })
  /** Questions about the team use figures only. No student's name or words go to the model. */
  route('POST /team/ask', async (c) => {
    const u = c.get('user'), b = z.strictObject({ ask: text(300), device: z.boolean().optional(), quick: z.literal(true).optional() }).parse(body(c)); await limit(`ai:${u.id}`, 20, 60)
    if (b.device) await mayDevice(c)
    const { o, model } = await tx(c, async (q, log) => { await log({ action: 'copilot.used', detail: { task: 'team' } }); const set = await settings(q); return { o: await figures(c, q, await roster(q, set)) as Team, model: set.model } }), known = teamAnswer(cleanQuestion(b.ask), o)
    if (known) return c.json({ ...known, engine: 'rules', known: true })
    const job: Job = { task: 'ask', text: cleanQuestion(b.ask), items: teamItems(o), about: 'team' }; let fallback = ''
    if (b.device) return c.json(ticket(job, bound(c)))
    if (process.env.OLLAMA_URL && !b.quick) try { return c.json(await run(job, model, u.id)) } catch (e) { fallback = why(e) }
    return c.json({ ...(fallback && { fallback }), found: false, text: 'The figures do not answer this directly. Try one of the suggested questions, or ask the local AI.', list: [], engine: 'rules', known: false })
  })

  /** Where each line of advice leads. Only students this person may see can be matched. */
  route('POST /copilot/where', async (c) => {
    const u = c.get('user'), b = z.strictObject({ lines: z.array(z.string().max(600)).max(20) }).parse(body(c)); await limit(`where:${u.id}`, 60, 60)
    return c.json(await tx(c, async (q) => { const rows = await roster(q, await settings(q), u.role === 'counsellor' ? u.id : null) as Member[], team = u.role === 'counsellor' ? [] : [...new Map(rows.filter((r) => r.owner_id).map((r) => [r.owner_id, { id: r.owner_id as string, name: r.owner as string }])).values()]; return { lines: b.lines.map((l) => where(l, rows, team, STAGE)) } }))
  })

  // ---------- Work for the model, step by step ----------
  const JobBody = z.discriminatedUnion('task', [
    z.strictObject({ task: z.literal('note'), student: uuid, note: text(6000), device: z.boolean().optional() }),
    z.strictObject({ task: z.literal('ask'), student: uuid, ask: text(300), device: z.boolean().optional() }),
    z.strictObject({ task: z.enum(['brief', 'draft']), student: uuid, wish: z.string().max(300).default(''), device: z.boolean().optional() }),
    z.strictObject({ task: z.literal('college'), ask: text(300), device: z.boolean().optional() }),
    z.strictObject({ task: z.literal('team'), ask: text(300), device: z.boolean().optional() }),
    z.strictObject({ task: z.enum(['day', 'order']), device: z.boolean().optional() }),
  ])
  route('POST /ai/jobs', async (c) => {
    const b = JobBody.parse(body(c)), u = c.get('user'); await limit(`ai:${u.id}`, 20, 60)
    if ((b.task === 'team' || b.task === 'order') && !may(u.role, 'oversee')) throw new Blocked(403, 'role', 'Only a Team Lead or manager can ask about the team.', { action: 'access.role', detail: { route: 'POST /ai/jobs team' } })
    if (b.device) await mayDevice(c)
    const st = b.device ? null : await aiState(k, u)
    if (st && !st.connected) throw new Blocked(409, 'ai_off', st.needs ?? 'The local AI is not connected.')
    const numbered = (xs: string[]): Item[] => xs.map((t, i) => ({ n: i + 1, id: null, text: t }))
    const job = await tx(c, async (q, log): Promise<Job> => {
      const set = await settings(q), student = 'student' in b ? await mustSee(c, q, b.student) : null
      if (student) await mayOpen(c, q, student)
      await log({ action: 'copilot.used', student: student?.id, detail: { task: b.task, where: b.device ? 'device' : st!.where } })
      if (b.task === 'note') return { task: 'note', text: cleanQuestion(b.note) }
      if (b.task === 'ask') return { task: 'ask', text: cleanQuestion(b.ask), items: items(await record(q, student!, set)), about: 'student' }
      if (b.task === 'brief' || b.task === 'draft') return { task: 'write', kind: b.task, text: cleanQuestion(b.wish), items: items(await record(q, student!, set)) }
      if (b.task === 'college') return { task: 'ask', text: cleanQuestion(b.ask), about: 'student', items: numbered((await q(`SELECT title,body,programme FROM answers ORDER BY updated_at DESC LIMIT 40`)).map((a) => `Approved information, ${a.title}: ${a.body}`)) }
      if (b.task === 'day') { const rows = (await roster(q, set, u.role === 'counsellor' ? u.id : null)).filter((r) => isActive(r) && r.next.by !== 'none').sort((x, y) => y.next.score - x.next.score); return { task: 'write', kind: 'day', text: '', items: numbered([`${rows.length} students need something. ${rows.filter(GROUPS.late.has).length} are late.`, ...rows.slice(0, 12).map((r) => `${String(r.name).split(' ')[0]}, ${r.programme || 'programme not chosen'}, ${r.stage}: ${r.next.title}. ${r.next.why}`)]) } }
      const o = await figures(c, q, await roster(q, set)) as Team
      return b.task === 'team' ? { task: 'ask', text: cleanQuestion(b.ask), items: teamItems(o), about: 'team' } : { task: 'write', kind: 'order', text: '', items: teamItems(o) }
    })
    if (b.device) return c.json(ticket(job, bound(c)))
    const id = await start(k, u, { task: 'job', job }, { model: st!.model, student: 'student' in b ? b.student : null, demo: st!.demo })
    if (!id) throw new Blocked(429, 'too_many_requests', 'You already have three requests with the AI. Wait for one to finish.')
    return c.json({ id, model: st!.model, label: st!.label, machine: st!.machine, where: st!.where })
  })
  route('GET /ai/jobs/:id', async (c) => {
    const id = uuid.safeParse(c.req.param('id')).data, r = id && await system(c, (q) => read(q, c.get('user'), id))
    if (!r) throw new Blocked(404, 'not_found', 'This request to the AI no longer exists.')
    if (r.student) await tx(c, (q) => mustSee(c, q, r.student!)) // The student may have moved to someone else in the meantime.
    return c.json(r)
  })
  /** The person decides. The answer itself is erased here: only the approved words live on, in the record. */
  route('POST /ai/jobs/:id/decided', async (c) => {
    const b = z.strictObject({ decision: z.enum(['approved', 'dismissed', 'read']) }).parse(body(c)), id = uuid.safeParse(c.req.param('id')).data
    await system(c, (q) => q(`UPDATE ai_jobs SET decided=$3, result=NULL, stage=CASE $3 WHEN 'approved' THEN 'saved' WHEN 'read' THEN 'done' ELSE 'dismissed' END WHERE id=$1 AND user_id=$2 AND status='done' AND decided IS NULL`, [id ?? null, c.get('user').id, b.decision])); return c.json({ ok: true })
  })

  // ---------- Setting it up ----------
  /** Visitors to a public demo may look, but only a real manager, or somebody at the server itself when EDUCRM_LOCAL_ADMIN=1, can install or remove a model. */
  const mayManage = (c: C) => { const u = c.get('user'); return u.role === 'manager' && (!u.sandbox || (!!process.env.OLLAMA_URL && process.env.EDUCRM_LOCAL_ADMIN === '1' && /^(127\.|::1$)/.test(c.get('who').ip))) }
  route('GET /ai', async (c) => {
    const u = c.get('user'), s = await aiState(k, u)
    if (u.role !== 'manager') return c.json({ state: { ...s, installed: [] }, chosen: s.model, manage: false, models: MODELS })
    const x = await system(c, async (q) => ({
      jobs: await q(`SELECT id,task,model,status,stage,machine,done::float8 AS done,total::float8 AS total,error,created_at FROM ai_jobs WHERE tenant_id=$1 AND task IN ('install','remove','test') AND created_at>now()-interval '1 day' ORDER BY created_at DESC LIMIT 4`, [u.tenant_id]),
      recent: await q(`SELECT j.task,j.model,j.status,j.decided,j.machine,u.name AS by,j.created_at,round(extract(epoch from j.finished_at-j.created_at)::numeric,1)::float8 AS seconds FROM ai_jobs j LEFT JOIN users u ON u.id=j.user_id WHERE j.tenant_id=$1 AND j.task NOT IN ('install','remove','test') ORDER BY j.created_at DESC LIMIT 12`, [u.tenant_id]),
      computers: await q(`SELECT id,label,enrolled_at,last_seen_at FROM devices WHERE tenant_id=$1 AND kind='connector' AND status='active' ORDER BY enrolled_at DESC`, [u.tenant_id]),
      flags: (await q(`SELECT device_ai, serves_demo FROM tenants WHERE id=$1`, [u.tenant_id]))[0],
    }))
    return c.json({ state: s, chosen: s.model, models: MODELS, manage: mayManage(c) || !!s.demo, ...x })
  })
  const Model = z.strictObject({ name: z.enum(MODELS.map((m) => m.name) as [string, ...string[]]) })
  route('POST /ai/choose', async (c) => { const u = c.get('user'), b = Model.parse(body(c)); return c.json(await tx(c, async (q, log) => { await asRole(q, 'educrm_system', 'educrm_app', () => q(`UPDATE tenants SET ai_test=CASE WHEN ai_model IS DISTINCT FROM $2 THEN NULL ELSE ai_test END, ai_model=$2 WHERE id=$1`, [u.tenant_id, b.name])); await log({ action: 'ai.changed', detail: { model: b.name } }); return { ok: true } })) })
  const manage = async (c: C, task: 'install' | 'remove' | 'test', model: string) => {
    const u = c.get('user'), s = await aiState(k, u)
    if (!mayManage(c) && !s.demo && !(task === 'test' && s.connected)) throw new Blocked(403, 'role', 'Models are managed by the institution’s own manager.')
    if (!s.where || s.shared && task !== 'test') throw new Blocked(409, 'ai_off', s.needs ?? 'Connect an AI computer first.')
    if (task === 'test' && !s.connected) throw new Blocked(409, 'ai_off', s.needs ?? 'The local AI is not connected.')
    const id = await start(k, u, { task }, { model, demo: s.demo }); if (!id) throw new Blocked(429, 'too_many_requests', 'The AI computer is still busy with your last request.')
    await tx(c, (_q, log) => log({ action: 'ai.changed', detail: { [task]: model } })); return c.json({ id })
  }
  route('POST /ai/install', (c) => manage(c, 'install', Model.parse(body(c)).name))
  route('POST /ai/remove', (c) => manage(c, 'remove', Model.parse(body(c)).name))
  route('POST /ai/test', async (c) => manage(c, 'test', (await aiState(k, c.get('user'))).model))

  // ---------- The connector: an office computer that asks for work. It signs each request with its own key, from the office network. ----------
  const machine = async (c: C) => { const d = await k.checkDevice(c); k.requireNetwork(d); if (d.kind !== 'connector') throw new Blocked(403, 'role', 'This device is not an AI computer.', { action: 'access.role', detail: { route: 'connector' } }); return d }
  const State = z.strictObject({ up: z.boolean(), version: z.string().max(40).nullable(), models: z.array(z.strictObject({ name: z.string().max(60), size: z.number() })).max(20) })
  app.post('/api/connector/next', async (c) => {
    const d = await machine(c), b = State.parse(body(c)), models = b.models.filter((m) => MODELS.some((x) => x.name === m.name)), until = Date.now() + 9000
    // A test institution made by the server's owner checks its AI by itself, once.
    if (b.up) { const [t] = await k.db.tx('educrm_system', {}, (q) => q(`SELECT u.id, u.tenant_id, u.role, coalesce(t.ai_model,$2) AS model FROM tenants t JOIN users u ON u.tenant_id=t.id AND u.role='manager' AND u.active WHERE t.id=$1 AND t.auto_open AND t.ai_test IS NULL AND NOT EXISTS (SELECT 1 FROM ai_jobs j WHERE j.tenant_id=t.id AND j.task='test' AND j.status IN ('queued','running') AND j.touched_at>now()-interval '60 seconds') LIMIT 1`, [d.tenant_id, DEFAULT_MODEL])); if (t && models.some((m) => m.name === t.model)) await start(k, t as User, { task: 'test' }, { model: t.model }) }
    for (;;) {
      const job = await k.db.tx('educrm_system', {}, async (q) => {
        await q(`UPDATE tenants SET ai_state=$2, ai_seen_at=now() WHERE id=$1`, [d.tenant_id, JSON.stringify({ up: b.up, version: b.version, models, machine: d.label })]); await q(`UPDATE devices SET last_seen_at=now() WHERE id=$1`, [d.id])
        return b.up ? take(q, d.tenant_id, d.label, d.id) : null
      })
      if (!job && Date.now() > until - 1000) await syncMail(k, d.tenant_id).catch(() => {}) // Replies arrive also while nobody has EduCRM open.
      if (job || Date.now() > until) return c.json({ job })
      await new Promise((r) => setTimeout(r, 900))
    }
  })
  /** A connector may only touch work that it was given. */
  const own = async (d: Record<string, any>, id: string) => { const [j] = await k.db.tx('educrm_system', {}, (q) => q(`SELECT j.id FROM ai_jobs j JOIN tenants t ON t.id=j.tenant_id WHERE j.id=$1 AND j.status='running' AND j.device_id=$2 AND (j.tenant_id=$3 OR t.is_sandbox)`, [id, d.id, d.tenant_id])); if (!j) throw new Blocked(404, 'not_found', 'This work is finished or belongs to another computer.') }
  app.post('/api/connector/progress', async (c) => {
    const d = await machine(c), b = z.strictObject({ id: uuid, words: z.number().int().min(0).max(1e6).optional(), done: z.number().min(0).max(1e13).optional(), total: z.number().min(0).max(1e13).optional() }).parse(body(c)); await own(d, b.id)
    await k.db.tx('educrm_system', {}, async (q) => { await q(`UPDATE ai_jobs SET words=coalesce($2,words), done=coalesce($3,done), total=coalesce($4,total), touched_at=now() WHERE id=$1`, [b.id, b.words ?? null, b.done ?? null, b.total ?? null]); await q(`UPDATE tenants SET ai_seen_at=now() WHERE id=$1`, [d.tenant_id]) }); return c.json({ ok: true })
  })
  app.post('/api/connector/done', async (c) => {
    const d = await machine(c), b = z.strictObject({ id: uuid, raw: z.string().max(16_000).default(''), ms: z.number().min(0).max(1e8).default(0), error: z.enum(['slow', 'download', 'down']).optional() }).parse(body(c)); await own(d, b.id)
    await complete(k, b.id, b.error ? { error: { slow: 'The model took too long.', download: 'The download stopped. Try again: it continues where it left off.', down: 'The model did not answer.' }[b.error] } : { raw: b.raw, ms: b.ms }); return c.json({ ok: true })
  })
}
