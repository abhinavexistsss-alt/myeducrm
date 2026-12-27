/** Students: lists, the daily queue, one record, and everything a person does with it. */
import { z } from 'zod'
import { asRole, type Q, type Row } from './db.js'
import { Blocked, text, uuid, type C, type Shared } from './http.js'
import { may } from './roles.js'
import { because, count, GROUPS, isActive, pick, type Filter, type Member } from './roster.js'
import { GatewayError, ingest } from './gateway.js'
import { lines, prepare, report } from './deliver.js'
import { normaliseEmail, normalisePhone, scrub } from './privacy.js'
import { commitmentIn, FIELDS, progressIn, TOPICS } from './insight.js'
import { ASKS, brief, STAGE } from './assist.js'
import { alerts, opening, ran } from './auto.js'
import { answerFor, docsFor, isCall as saysCall, retryAt, span } from './next.js'
import { aiState } from './office-ai.js'
import { syncMail } from './routes-channels.js'

export const PAGE = 25
export const STAGES = ['new', 'contacted', 'counselling', 'applied', 'offered', 'enrolled', 'lost'] as const
export const RECENT = `SELECT r.id,r.key,r.text,r.at,r.student_id,r.status FROM automation_runs r WHERE r.at>now()-interval '1 day' ORDER BY r.at DESC LIMIT 30`
export const named = (runs: Row[]) => runs.flatMap((r) => (r.student_id ? [r.student_id as string] : []))
export const card = ({ next, asks: _a, ...r }: Member): Row => ({ ...r, kind: next.kind, title: next.title, reason: next.why, by: next.by, score: next.score })
const TODAY = `(date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')`
const swept = new Map<string, number>()
const short = (n: string | null) => (n ?? '').split(' ')[0]

export const Filters = { stage: z.enum(STAGES).optional(), group: z.enum(Object.keys(GROUPS) as [string, ...string[]]).optional(), owner: z.union([uuid, z.literal('none')]).optional(), team: uuid.optional(), topic: z.string().max(20).optional(), noanswer: z.literal('1').transform(() => true).optional(), worry: z.string().max(120).optional(), programme: z.string().max(60).optional(), source: z.string().max(40).optional(), search: z.string().trim().max(60).optional() }
/** Refuses a change made on an old copy of the record, and says what is different now. The row must already be locked. */
export async function sameVersion(q: Q, st: Row, seen: number | undefined) {
  if (seen === undefined) throw new Blocked(400, 'version', 'This page is out of date. Reload it, then try again.')
  if (st.version === seen) return
  const [x] = await q(`SELECT (SELECT name FROM users WHERE id=$1) AS by, (SELECT name FROM users WHERE id=$2) AS owner`, [st.changed_by, st.owner_id])
  throw new Blocked(409, 'conflict', `${x.by ?? 'EduCRM'} changed ${short(st.name)} ${Date.now() - +new Date(st.changed_at ?? Date.now()) < 120_000 ? 'just now' : `${span((Date.now() - +new Date(st.changed_at)) / 3600_000)} ago`}, so your change was not saved. Now: ${STAGE[st.stage]}, ${x.owner ? `with ${x.owner}` : 'no counsellor'}${st.escalated ? ', help requested' : ''}. Look at it again, then decide.`, undefined, { now: { version: st.version, stage: st.stage, owner: x.owner, by: x.by } })
}
/** Reads one student for a change. Two people cannot be inside at the same time. */
export async function forChange(k: Shared, c: C, q: Q, id: string, seen: number | undefined) { const st = await k.mustSee(c, q, id); const [now] = await q(`SELECT * FROM students WHERE id=$1 FOR UPDATE`, [st.id]); if (!now) return k.mustSee(c, q, id); await sameVersion(q, now, seen); return now }

export function studentRoutes(k: Shared) {
  const { route, tx, system, settings, body, mustSee, mayOpen, record, roster, disclose } = k
  const ListQuery = z.strictObject({ page: z.coerce.number().int().min(0).max(40).default(0), view: z.enum(['escalated', 'stalled', 'unassigned']).optional(), ...Filters })
  route('GET /students', async (c) => {
    const p = ListQuery.safeParse(c.req.query())
    if (!p.success) throw new Blocked(400, 'list_rules', `Lists show ${PAGE} students at a time. The size cannot be changed.`, { action: 'export.attempt', detail: { query: Object.keys(c.req.query()).slice(0, 6) } })
    const { page, view, ...f } = p.data, filter: Filter = { ...f, ...(view ? { group: { escalated: 'help', stalled: 'long', unassigned: 'unassigned' }[view] } : {}) }
    return c.json(await tx(c, async (q, log) => {
      const all = pick(await roster(q, await settings(q)), filter)
      all.sort(filter.group || filter.topic || filter.worry ? (a, b) => b.next.score - a.next.score || +new Date(b.created_at) - +new Date(a.created_at) : (a, b) => +new Date(b.created_at) - +new Date(a.created_at) || (a.id < b.id ? -1 : 1))
      const rows = all.slice(page * PAGE, (page + 1) * PAGE)
      await disclose(c, q, log, rows.map((r) => r.id), filter.group ?? 'students')
      const g = filter.group ? GROUPS[filter.group] : null
      return { students: rows.map((r) => ({ ...card(r), because: because(r, filter) })), total: all.length, more: all.length > (page + 1) * PAGE, label: g?.label ?? null, meaning: g?.meaning ?? null }
    }))
  })
  /** Finds students whose first name appears in a question, so "Why is Nisha stuck?" is about Nisha. */
  route('GET /students/named', async (c) => {
    const { q: said } = z.strictObject({ q: z.string().trim().max(300) }).parse(c.req.query()), words = [...new Set(said.toLowerCase().replace(/['’]s\b/g, '').match(/\p{L}{3,}/gu) ?? [])].slice(0, 40)
    return c.json(await tx(c, async (q, log) => {
      const rows = await q(`SELECT s.id,s.name,s.programme,u.name AS owner FROM students s LEFT JOIN users u ON u.id=s.owner_id WHERE lower(split_part(s.name,' ',1))=ANY($1) ORDER BY (strpos(lower($2), lower(s.name))>0) DESC, s.last_inbound_at DESC NULLS LAST LIMIT 4`, [words, said])
      await disclose(c, q, log, rows.map((r) => r.id), 'named in a question')
      return { students: rows }
    }))
  })
  k.forbid(['/students/export'], () => { throw new Blocked(403, 'export_blocked', 'EduCRM has no export. Student data stays in the office.', { action: 'export.attempt', detail: { route: '/students/export' } }) })

  /** Orders the day. Each student carries the next step and the reason for it. */
  route('GET /queue', async (c) => { await k.sweep(c.get('user').tenant_id); return c.json(await tx(c, async (q, log) => {
    const u = c.get('user'), set = await settings(q), rows = (await roster(q, set, u.role === 'counsellor' ? u.id : null)).filter(isActive)
    const ranked = rows.sort((a, b) => b.next.score - a.next.score || +new Date(b.created_at) - +new Date(a.created_at)), page = ranked.slice(0, PAGE), todo = ranked.filter(GROUPS.todo.has)
    const recent = (await q(RECENT)).filter((r) => u.role !== 'counsellor' || !r.student_id || page.some((p) => p.id === r.student_id)).slice(0, 12)
    // Every timed promise of the day counts, also of students far down the list. Late ones first, then the nearest.
    const timed = ranked.filter((r) => r.due_at && +new Date(r.due_at) < Date.now() + 14 * 3600_000).sort((a, b) => +new Date(a.due_at) - +new Date(b.due_at)), past = timed.filter((r) => +new Date(r.due_at) < Date.now())
    const plan = [...past.slice(-12), ...timed.slice(past.length, past.length + 12)].map((r) => ({ id: r.id, name: r.name, text: r.promise, at: r.due_at }))
    await disclose(c, q, log, [...new Set([...page.map((r) => r.id), ...plan.map((r) => r.id), ...named(recent)])], 'queue')
    const [today] = await q(`SELECT (SELECT count(DISTINCT student_id)::int FROM interactions WHERE actor_id=$1 AND at>=${TODAY}) AS helped, (SELECT count(*)::int FROM loops WHERE closed_by=$1 AND closed_at>=${TODAY}) AS closed, (SELECT count(*)::int FROM automation_runs WHERE at>=${TODAY}) AS auto`, [u.id])
    const [pool] = u.role === 'counsellor' ? await asRole(q, 'educrm_system', 'educrm_app', () => q(`SELECT count(*)::int AS n FROM students WHERE tenant_id=$1 AND owner_id IS NULL AND stage NOT IN ('enrolled','lost')`, [u.tenant_id])) : [{ n: 0 }]
    return { students: page.map(card), up: todo[0] ? { id: todo[0].id, name: todo[0].name, programme: todo[0].programme, question: todo[0].question, ...todo[0].next } : null, total: ranked.length, todo: todo.length, counts: count(rows), alerts: alerts(rows, u.role === 'counsellor'), opening: opening(rows), today, plan, planned: { past: past.length, ahead: timed.length - past.length }, runs: recent, pool: pool.n }
  })) })

  // ---------- Live changes ----------
  /** Says only what changed, never the words. Pages ask every few seconds and load again when the stamp is different. */
  route('GET /pulse', async (c) => {
    const u = c.get('user')
    if (Date.now() - (swept.get(u.tenant_id) ?? 0) > 60_000) { if (swept.size > 5000) swept.clear(); swept.set(u.tenant_id, Date.now()); await k.sweep(u.tenant_id) } // Time-based rules also run while people only watch.
    await syncMail(k, u.tenant_id).catch(() => {})
    const [ai, x] = [await aiState(k, u), await tx(c, async (q) => {
      const [e] = await q(`SELECT coalesce(max(id),0)::text||'/'||count(*) FILTER (WHERE at>now()-interval '10 minutes') AS stamp FROM events WHERE id > (SELECT coalesce(max(id),0)-400 FROM events)`)
      const [n] = await q(`SELECT count(*) FILTER (WHERE read_at IS NULL)::int AS unread, coalesce(max(at)::text,'') AS last FROM notices`)
      return { stamp: `${e.stamp}/${n.unread}/${n.last}`, unread: n.unread as number, notices: await q(`SELECT id,student_id,kind,text,at,read_at IS NULL AS fresh FROM notices ORDER BY at DESC LIMIT 12`), changes: await q(`SELECT DISTINCT ON (e.student_id, e.kind) e.id::text AS id, e.student_id, e.kind, e.at, e.actor_id=$1 AS mine FROM events e WHERE e.at>now()-interval '30 seconds' ORDER BY e.student_id, e.kind, e.id DESC LIMIT 30`, [u.id]) }
    })]
    return c.json({ ...x, ai, now: Date.now() })
  })
  route('POST /notices/read', async (c) => c.json(await tx(c, async (q) => { await q(`UPDATE notices SET read_at=now() WHERE read_at IS NULL`); return { ok: true } })))

  // ---------- Students nobody owns yet ----------
  route('GET /pool', async (c) => c.json(await system(c, async (q) => {
    const at = Math.min(500, Math.max(0, Number.parseInt(c.req.query('page') ?? '0') || 0)), rows = await q(`SELECT count(*) OVER ()::int AS total, s.id,s.programme,s.city,s.source,s.created_at,(SELECT l.text FROM loops l WHERE l.student_id=s.id AND l.status='open' AND l.kind='question' ORDER BY l.opened_at LIMIT 1) AS question FROM students s WHERE s.tenant_id=$1 AND s.owner_id IS NULL AND s.stage NOT IN ('enrolled','lost') ORDER BY s.created_at, s.id LIMIT 20 OFFSET $2`, [c.get('user').tenant_id, at * 20])
    return { students: rows.map(({ total: _t, ...r }) => r), total: rows[0]?.total ?? 0, page: at, size: 20 } // No names: the student is not yours until you take them.
  })))
  route('POST /pool/:id/claim', async (c) => {
    const u = c.get('user'), id = uuid.safeParse(c.req.param('id')).data
    return c.json(await system(c, async (q, log) => {
      const [me] = await q(`SELECT capacity, accepting, (SELECT count(*)::int FROM students WHERE owner_id=u.id AND stage NOT IN ('enrolled','lost')) AS load FROM users u WHERE id=$1 FOR UPDATE`, [u.id])
      if (!me.accepting) throw new Blocked(400, 'paused', 'You are not receiving new students now. Ask your Team Lead to change that.')
      if (me.load >= me.capacity) throw new Blocked(400, 'full', `You already look after ${me.load} students, which is your limit.`)
      // One statement decides. If two counsellors press at the same moment, the second finds the place already taken.
      const [s] = id ? await q(`UPDATE students SET owner_id=$2, allocation_reason=$4 WHERE id=$1 AND tenant_id=$3 AND owner_id IS NULL AND stage NOT IN ('enrolled','lost') RETURNING id,name`, [id, u.id, u.tenant_id, `${short(u.name)} took this student from the waiting list.`]) : []
      if (!s) { await log({ action: 'student.claim', outcome: 'blocked', detail: { reason: 'already taken' } }); return null }
      await log({ action: 'student.updated', student: s.id, detail: { claimed: true } }); return { id: s.id, name: s.name }
    }).then((r) => { if (!r) throw new Blocked(409, 'taken', 'Another counsellor took this student a moment ago. Choose another one.'); return r }))
  })

  // ---------- One student ----------
  route('GET /students/:id', async (c) => c.json(await tx(c, async (q, log) => {
    const st = await mustSee(c, q, c.req.param('id')!)
    await mayOpen(c, q, st)
    await log({ action: 'student.viewed', student: st.id })
    const contacts = await q(`SELECT kind, masked FROM student_contacts WHERE student_id=$1 ORDER BY kind DESC`, [st.id])
    const set = await settings(q), rec = await record(q, st, set), { timeline, loops, facts } = rec
    const [who] = await q(`SELECT (SELECT name FROM users WHERE id=$1) AS owner, (SELECT name FROM teams WHERE id=$2) AS team, (SELECT name FROM users WHERE id=$3) AS changed_by`, [st.owner_id, st.team_id, st.changed_by])
    const owners = await q(`SELECT from_name,to_name,by_name,reason,at FROM assignments WHERE student_id=$1 ORDER BY at DESC LIMIT 20`, [st.id])
    const twins = await q(`SELECT id, programme, city FROM students WHERE lower(name)=lower($1) AND id<>$2 LIMIT 3`, [st.name, st.id])
    const answers = [...new Set(loops.filter((l) => l.kind === 'question').map((l) => l.topic))].flatMap((t) => { const a = answerFor(rec.answers, t, st.programme); return a ? [a] : [] })
    const told = timeline.find((i) => i.direction === 'in' && progressIn(String(i.body))), step = told && progressIn(String(told.body)), order = STAGES.indexOf(st.stage)
    const suggest = step && order < STAGES.indexOf(step) ? { stage: step, why: String(told.body).slice(0, 160), source: told.id } : null
    const unknown = Object.keys(FIELDS).filter((x) => ['budget', 'family', 'contact_time', 'background'].includes(x) && !facts.some((f) => f.field === x)).map((x) => FIELDS[x])
    const chats = await q(`SELECT DISTINCT ON (visitor_id) id, body, at, coalesce((meta->>'unconfirmed')::boolean,false) AS unconfirmed FROM interactions WHERE student_id=$1 AND visitor_id IS NOT NULL AND direction='in' AND at>now()-interval '1 day' ORDER BY visitor_id, at DESC LIMIT 20`, [st.id])
    return { ...st, tenant_id: undefined, stamp: await stampOf(q, st), chats, owner: who.owner, team: who.team, changed_by: who.changed_by, owners, contacts, timeline, loops, facts, answers, missing: unknown, twins, next: rec.next, brief: brief(rec), suggest, retry: set.on('retry'), asks: ASKS, stall: set.stall[st.stage] ?? null, docs: ['applied', 'offered', 'enrolled'].includes(st.stage) ? docsFor(st.programme).map((d) => ({ doc: d, have: rec.docs.includes(d) })) : [] }
  })))
  /** Says only whether something changed. The page then opens the record again, which is logged. */
  route('GET /students/:id/stamp', async (c) => c.json(await tx(c, async (q) => { const st = await mustSee(c, q, c.req.param('id')!); return { stamp: await stampOf(q, st) } })))
  k.forbid(['/students/:id/contact'], async (c) => { const id = c.req.param('id')!; await tx(c, (q) => mustSee(c, q, id)); throw new Blocked(403, 'masked', 'Full contact details are never shown to anyone. Use the call or message buttons.', { action: 'contact.reveal', student: id }) })

  route('POST /students', async (c) => {
    const u = c.get('user')
    const b = z.strictObject({ name: text(80), phone: z.string().max(20), email: z.string().max(120).optional(), programme: z.string().trim().max(60).default(''), city: z.string().max(60).default(''), channel: z.enum(['walkin', 'call']), note: text(1000) }).parse(body(c))
    if (!normalisePhone(b.phone)) throw new Blocked(400, 'phone', 'Enter a 10-digit mobile number.')
    if (b.email && !normaliseEmail(b.email)) throw new Blocked(400, 'email', 'Enter a complete email address, or leave it empty.')
    await k.limit(`capture:${u.id}`, 40, 3600)
    const r = await k.db.tx('educrm_system', {}, (q) => ingest(q, u.tenant_id, { channel: b.channel, body: b.note, mode: 'live', from: { name: b.name, phone: b.phone, email: b.email || undefined }, programme: b.programme, city: b.city, source: b.channel === 'walkin' ? 'walk-in' : 'phone' }, c.get('who')))
    return c.json(await tx(c, async (q) => {
      const [v] = await q(`SELECT s.id, s.allocation_reason FROM students s WHERE s.id=$1`, [r.student])
      // Counsellors get the same words every time, so this form cannot be used to test whose numbers are on record.
      if (!v || u.role === 'counsellor') return { created: true, visible: false, id: null, reason: 'Saved. If this student is yours, they are now on your list. If not, their own counsellor has been given the visit. To tell the visitor who will help, ask your Team Lead.' }
      return { created: r.created, visible: true, id: v.id, reason: r.created ? v.allocation_reason : 'This student was already in EduCRM. The visit was added to the existing record.' }
    }))
  })

  /** A list goes in, and never comes out again. The browser sends the file in small parts, and each row passes the same intake as any enquiry. */
  route('POST /students/import', async (c) => {
    const u = c.get('user'); if (u.pretend && !u.sandbox) throw new Blocked(409, 'practice', 'This office holds invented students only. Bring your list into your own institution.')
    const cell = (n: number) => z.string().trim().max(n).default(''), b = z.strictObject({ source: z.string().trim().max(40).default('imported list'), rows: z.array(z.strictObject({ name: cell(80), phone: cell(20), email: cell(120), programme: cell(60), city: cell(60), note: cell(1000) })).min(1).max(25) }).parse(body(c)); await k.limit(`import:${u.tenant_id}`, 400, 3600)
    const bad: number[] = []; let created = 0, joined = 0
    await k.db.tx('educrm_system', {}, async (q) => { for (const [i, r] of b.rows.entries()) { if (!r.name || (!normalisePhone(r.phone) && !normaliseEmail(r.email))) { bad.push(i); continue } const x = await ingest(q, u.tenant_id, { channel: 'walkin', body: r.note || `Added from ${b.source}.`, mode: u.sandbox ? 'simulated' : 'live', from: { name: r.name, phone: r.phone || undefined, email: r.email || undefined }, programme: r.programme, city: r.city, source: b.source, meta: { imported: true } }, c.get('who')); if (x.created) created++; else joined++ } })
    return c.json({ created, joined, bad })
  })

  route('GET /channels/state', async (c) => c.json(await system(c, (q) => lines(q, c.get('user').tenant_id, c.get('user').pretend))))
  route('POST /students/:id/messages', async (c) => {
    const u = c.get('user')
    const b = z.strictObject({ channel: z.enum(['whatsapp', 'sms', 'email', 'webchat', 'video', 'call']), body: z.string().trim().max(2000).default(''), closes: z.array(uuid).max(20).default([]), reply_to: uuid.optional(), at: z.iso.datetime().optional(), check: z.literal(true).optional() }).parse(body(c)), isCall = b.channel === 'call'
    if (!isCall && !b.body) throw new Blocked(400, 'invalid', 'Write the message first.')
    if (!u.pretend) await k.limit(`send:${u.id}`, 30, 600)
    /** What follows once a message is really on its way. A refused message changes nothing. */
    const done = async (q: Q, st: Row, interaction: string, words: string) => {
      if (b.closes.length) await q(`UPDATE loops SET status='closed', closed_at=now(), closed_by=$1 WHERE id=ANY($2::uuid[]) AND student_id=$3 AND status='open'`, [u.id, b.closes, st.id])
      await q(`UPDATE students SET last_outbound_at=now(), stage=CASE WHEN stage='new' THEN 'contacted' ELSE stage END, stage_since=CASE WHEN stage='new' THEN now() ELSE stage_since END WHERE id=$1`, [st.id])
      const will = isCall || b.channel === 'video' ? null : commitmentIn(words)
      // The same call may already be planned, because the student asked for it. One call, one entry.
      const same = will && saysCall(will.text) ? await q(`SELECT 1 FROM loops WHERE student_id=$1 AND status='open' AND kind='promise' AND text ~* '\\m(call|ring|phone)' AND abs(extract(epoch FROM due_at-$2::timestamptz))<10800 LIMIT 1`, [st.id, will.due]) : []
      if (will && !same.length) { await q(`INSERT INTO loops (tenant_id,student_id,kind,text,due_at,source_interaction_id) VALUES ($1,$2,'promise',$3,$4,$5)`, [u.tenant_id, st.id, will.text.slice(0, 200), will.due, interaction]); await asRole(q, 'educrm_system', 'educrm_app', () => ran(q, u.tenant_id, 'remember', interaction, `Added a follow-up from what was written to ${st.name}`, st.id)) }
      return will && { text: will.text, due: will.due }
    }
    const first = await tx(c, async (q, log) => {
      const st = await mustSee(c, q, c.req.param('id')!), clean = scrub(b.body)
      if (b.check && clean.found) return { hidden: clean.clean } // Nothing is sent. The writer sees first what would be hidden.
      const [chat] = b.channel === 'webchat' && b.reply_to ? await q(`SELECT visitor_id FROM interactions WHERE id=$2 AND student_id=$1 AND visitor_id IS NOT NULL AND direction='in'`, [st.id, b.reply_to]) : []
      if (b.channel === 'webchat' && !chat) throw new GatewayError('Choose which chat message you are answering, or use another channel.')
      const words = isCall ? (u.pretend ? 'Practice call. No phone rang.' : 'Phone call') : clean.clean, mode = u.pretend && b.channel !== 'webchat' ? 'simulated' : 'live'
      const [i] = await q(`INSERT INTO interactions (tenant_id,student_id,channel,direction,body,mode,actor_id,visitor_id) VALUES ($1,$2,$3,'out',$4,$5,$6,$7) RETURNING id`, [u.tenant_id, st.id, b.channel, words, mode, u.id, chat?.visitor_id ?? null])
      const p = await prepare(q, { tenant: u.tenant_id, intake: u.intake, pretend: u.pretend, user: u.id, student: st, channel: b.channel, text: words, interaction: i.id, settings: b.at ? { at: b.at } : {} })
      await log({ action: isCall ? 'contact.called' : 'contact.messaged', student: st.id, detail: { channel: b.channel, mode, scrubbed: clean.found } })
      const planned = p.send ? null : await done(q, st, i.id, words)
      return { st, i: i.id as string, p, words, mode, planned }
    })
    if ('hidden' in first) return c.json(first)
    const { st, i, p, words, mode, planned } = first, base = { id: i, student: st.name, channel: b.channel, to: p.to, mode }
    if (!p.send) return c.json({ ...base, status: b.channel === 'webchat' ? 'sent' : 'simulated', provider: b.channel === 'webchat' ? 'EduCRM web chat' : 'Simulated', account: null, ref: null, next: b.channel === 'webchat' ? 'It is in the student’s chat window now. Their reply appears here.' : isCall ? 'No phone rang, because this student is invented. Write down what was said.' : 'Nothing left EduCRM, because this student is invented.', planned })
    // Saved above, so a crash from here on still leaves a trace. Only now is the outside service asked.
    const out = await p.send()
    // What the service said is saved first and alone, so nothing that happens afterwards can lose it.
    await system(c, async (q) => {
      if (out.shown) await q(`UPDATE interactions SET body=$2 WHERE id=$1`, [i, scrub(out.shown).clean])
      await report(q, p.delivery, out.status, out.provider, { error: out.error, refs: out.ref ? [out.ref] : [], thread: out.thread })
    })
    const went = !['failed', 'unsure'].includes(out.status) && !isCall
    // The student may have moved to a colleague while the service was answering. The message still went out, so the record follows it.
    const final = !went ? null : await tx(c, async (q) => ((await q(`SELECT 1 FROM students WHERE id=$1`, [st.id])).length ? { planned: await done(q, st, i, words) } : null)).catch(() => null) ?? { planned: await system(c, (q) => done(q, st, i, words)) }
    return c.json({ ...base, status: out.status, provider: out.provider, account: out.account, ref: out.ref, next: out.next, error: out.error, planned: final?.planned ?? null })
  })
  /** While somebody waits for the college, a student can be put off for eight days at most. */
  async function notTooFar(q: Q, st: Row, at: string) {
    const [w] = await q(`SELECT 1 AS x FROM loops WHERE student_id=$1 AND status='open' AND (kind='question' OR due_at<now()) LIMIT 1`, [st.id]), days = w ? 8 : 60
    if (+new Date(at) < Date.now() || +new Date(at) > Date.now() + days * 864e5) throw new Blocked(400, 'later', w ? `${String(st.name).split(' ')[0]} is waiting for us. Choose a time in the next 8 days.` : 'Choose a time in the next 60 days.')
  }
  /** After a call: nobody answered, or they asked for another time. */
  route('POST /students/:id/outcome', async (c) => {
    const u = c.get('user'), b = z.strictObject({ result: z.enum(['no_answer', 'later']), due: z.iso.datetime().optional() }).parse(body(c))
    return c.json(await tx(c, async (q, log) => {
      const st = await mustSee(c, q, c.req.param('id')!), { on } = await settings(q)
      if (b.due) await notTooFar(q, st, b.due)
      const [best] = await q(`SELECT value FROM facts WHERE student_id=$1 AND field='contact_time' ORDER BY created_at DESC LIMIT 1`, [st.id])
      const due = b.due ?? (on('retry') || b.result === 'later' ? retryAt(best?.value) : null)
      const [i] = await q(`INSERT INTO interactions (tenant_id,student_id,channel,direction,body,meta,actor_id) VALUES ($1,$2,'note','internal',$3,'{}',$4) RETURNING id`, [u.tenant_id, st.id, b.result === 'no_answer' ? 'Nobody answered the call.' : 'Asked to be called at another time.', u.id])
      if (due) {
        const [had] = await q(`UPDATE loops SET due_at=$2, tries=tries+CASE WHEN $3 AND EXISTS (SELECT 1 FROM interactions c WHERE c.student_id=$1 AND c.direction='out' AND c.channel='call' AND c.at>now()-interval '1 hour') THEN 1 ELSE 0 END WHERE id=(SELECT id FROM loops WHERE student_id=$1 AND status='open' AND kind='promise' AND text ~* '\\m(call|ring|speak|check in)' ORDER BY due_at LIMIT 1) RETURNING id`, [st.id, due, b.result === 'no_answer'])
        if (!had) await q(`INSERT INTO loops (tenant_id,student_id,kind,text,due_at,source_interaction_id) VALUES ($1,$2,'promise','Call again',$3,$4)`, [u.tenant_id, st.id, due, i.id])
        if (b.result === 'no_answer') await asRole(q, 'educrm_system', 'educrm_app', () => ran(q, u.tenant_id, 'retry', i.id, `Planned another call to ${st.name}`, st.id))
      }
      await log({ action: 'student.updated', student: st.id, detail: { call: b.result, follow_up: !!due } }); return { due, best: best?.value ?? null }
    }))
  })
  route('POST /students/:id/later', async (c) => {
    const b = z.strictObject({ until: z.iso.datetime() }).parse(body(c))
    return c.json(await tx(c, async (q, log) => {
      const st = await mustSee(c, q, c.req.param('id')!)
      await notTooFar(q, st, b.until)
      // A promise keeps its place on the list: moving it changes its date, so it cannot be hidden and forgotten.
      const moved = await q(`UPDATE loops SET due_at=$2 WHERE student_id=$1 AND status='open' AND kind='promise' AND due_at<$2 RETURNING id`, [st.id, b.until])
      await q(`UPDATE students SET snoozed_until=$2 WHERE id=$1`, [st.id, b.until])
      await log({ action: 'student.updated', student: st.id, detail: { set_aside: b.until, moved: moved.length } }); return { ok: true }
    }))
  })
  route('POST /students/:id/docs', async (c) => {
    const u = c.get('user'), b = z.strictObject({ doc: z.enum(docsFor('MBA') as [string, ...string[]]), have: z.boolean() }).parse(body(c))
    return c.json(await tx(c, async (q, log) => {
      const st = await mustSee(c, q, c.req.param('id')!)
      if (b.have) await q(`INSERT INTO student_docs (tenant_id,student_id,doc,marked_by) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [u.tenant_id, st.id, b.doc, u.id]); else await q(`DELETE FROM student_docs WHERE student_id=$1 AND doc=$2`, [st.id, b.doc])
      await log({ action: 'student.updated', student: st.id, detail: { document: b.doc, received: b.have } }); return { ok: true }
    }))
  })
  route('POST /students/:id/notes', async (c) => {
    const u = c.get('user')
    const b = z.strictObject({
      note: text(6000), stage: z.enum(['contacted', 'counselling', 'applied']).optional(), summary: z.string().max(800).optional(), facts: z.array(z.strictObject({ field: z.enum(Object.keys(FIELDS) as [string, ...string[]]), value: text(120), quote: z.string().max(300).default(''), basis: z.enum(['stated', 'inferred']) })).max(10).default([]),
      questions: z.array(z.strictObject({ text: text(200), topic: z.string().max(20) })).max(5).default([]), promise: z.strictObject({ text: text(200), due: z.iso.datetime() }).nullable().default(null), closes: z.array(uuid).max(20).default([]),
    }).parse(body(c))
    return c.json(await tx(c, async (q, log) => {
      const st = await mustSee(c, q, c.req.param('id')!), clean = scrub(b.note).clean
      if (b.promise && +new Date(b.promise.due) > Date.now()) await notTooFar(q, st, b.promise.due)
      const [i] = await q(`INSERT INTO interactions (tenant_id,student_id,channel,direction,body,meta,actor_id) VALUES ($1,$2,'note','internal',$3,$4,$5) RETURNING id`, [u.tenant_id, st.id, scrub(b.summary || clean).clean, JSON.stringify(b.summary && b.summary !== clean ? { original: clean } : {}), u.id])
      for (const f of b.facts) await q(`INSERT INTO facts (tenant_id,student_id,field,value,basis,quote,source_interaction_id,approved_by) SELECT $1,$2,$3,$4,$5,$6,$7,$8 WHERE NOT EXISTS (SELECT 1 FROM facts WHERE student_id=$2 AND field=$3 AND value=$4)`, [u.tenant_id, st.id, f.field, scrub(f.value).clean, clean.toLowerCase().includes(f.quote.toLowerCase()) && f.quote ? f.basis : 'inferred', scrub(f.quote).clean, i.id, u.id])
      for (const x of b.questions) await q(`INSERT INTO loops (tenant_id,student_id,kind,topic,text,source_interaction_id) SELECT $1,$2,'question',$3,$4,$5 WHERE NOT EXISTS (SELECT 1 FROM loops WHERE student_id=$2 AND kind='question' AND status='open' AND ((topic=$3 AND $3<>'other') OR lower(text)=lower($4)))`, [u.tenant_id, st.id, TOPICS[x.topic] ? x.topic : 'other', scrub(x.text).clean, i.id])
      if (b.closes.length) await q(`UPDATE loops SET status='closed', closed_at=now(), closed_by=$1 WHERE id=ANY($2::uuid[]) AND student_id=$3 AND status='open'`, [u.id, b.closes, st.id])
      if (b.promise) await q(`INSERT INTO loops (tenant_id,student_id,kind,text,due_at,source_interaction_id) VALUES ($1,$2,'promise',$3,$4,$5)`, [u.tenant_id, st.id, scrub(b.promise.text).clean, b.promise.due, i.id])
      if (b.stage && STAGES.indexOf(b.stage) > STAGES.indexOf(st.stage)) await q(`UPDATE students SET stage=$2, stage_since=now() WHERE id=$1`, [st.id, b.stage])
      await q(`UPDATE students SET snoozed_until=NULL WHERE id=$1`, [st.id])
      await log({ action: 'student.updated', student: st.id, detail: { note: true, ...(b.stage ? { stage: b.stage } : {}), facts: b.facts.length, follow_up: !!b.promise } })
      return { ok: true }
    }))
  })
  route('POST /loops/:id/close', async (c) => c.json(await tx(c, async (q, log) => {
    const [l] = uuid.safeParse(c.req.param('id')!).success ? await q(`UPDATE loops SET status='closed', closed_at=now(), closed_by=$1 WHERE id=$2 AND status='open' RETURNING student_id`, [c.get('user').id, c.req.param('id')]) : []
    if (!l) throw new Blocked(404, 'not_found', 'This item is already done or is not yours.')
    await log({ action: 'student.updated', student: l.student_id, detail: { closed: true } }); return { ok: true }
  })))
  route('DELETE /facts/:id', async (c) => c.json(await tx(c, async (q, log) => {
    const [f] = uuid.safeParse(c.req.param('id')!).success ? await q(`DELETE FROM facts WHERE id=$1 RETURNING student_id, field`, [c.req.param('id')]) : []
    if (!f) throw new Blocked(404, 'not_found', 'This detail is already removed.')
    await log({ action: 'student.updated', student: f.student_id, detail: { removed: f.field } }); return { ok: true }
  })))
  route('PATCH /students/:id', async (c) => {
    const u = c.get('user')
    const b = z.strictObject({ version: z.number().int().optional(), stage: z.enum(STAGES).optional(), lost_reason: text(120).optional(), escalated: z.boolean().optional(), escalation_note: text(300).optional(), owner_id: uuid.optional() }).parse(body(c))
    if (b.owner_id && !may(u.role, 'assign')) throw new Blocked(403, 'role', 'Only a Team Lead or manager can give a student to someone else.', { action: 'access.role', detail: { route: 'PATCH /students/:id owner' } })
    if (b.stage === 'lost' && !b.lost_reason) throw new Blocked(400, 'reason', 'Say why the student is leaving.')
    if (b.escalated && !b.escalation_note) throw new Blocked(400, 'reason', 'Say what you need help with.')
    return c.json(await tx(c, async (q, log) => {
      const st = await forChange(k, c, q, c.req.param('id')!, b.version)
      if (b.stage && b.stage !== st.stage) await q(`UPDATE students SET stage=$2, stage_since=now(), lost_reason=$3 WHERE id=$1`, [st.id, b.stage, b.stage === 'lost' ? scrub(b.lost_reason!).clean : null])
      if (b.escalated !== undefined) await q(`UPDATE students SET escalated=$2, escalation_note=$3 WHERE id=$1`, [st.id, b.escalated, b.escalated ? scrub(b.escalation_note!).clean : null])
      if (b.owner_id) await give(c, q, st, b.owner_id)
      await log({ action: 'student.updated', student: st.id, detail: { ...(b.stage ? { stage: b.stage, from: st.stage } : {}), ...(b.owner_id ? { reassigned: true } : {}), ...(b.escalated !== undefined ? { escalated: b.escalated } : {}) } })
      const [n] = await q(`SELECT version FROM students WHERE id=$1`, [st.id]); return { ok: true, version: n?.version ?? null }
    }))
  })
}
const stampOf = async (q: Q, st: Row) => (await q(`SELECT (SELECT count(*) FROM interactions WHERE student_id=$1)||'/'||(SELECT count(*) FROM loops WHERE student_id=$1 AND status='open')||'/'||$2||'/'||coalesce((SELECT max(updated_at)::text FROM deliveries WHERE student_id=$1),'') AS stamp`, [st.id, String(st.version)]))[0].stamp as string
/** Gives a student to one counsellor. The database moves the team with it, writes the history and tells both counsellors. */
export async function give(c: C, q: Q, st: Row, to: string) {
  const u = c.get('user'), [o] = await q(`SELECT id,name,team_id FROM users WHERE id=$1 AND role='counsellor' AND active AND ($2='manager' OR team_id=$3)`, [to, u.role, u.team_id])
  if (!o) throw new Blocked(400, 'owner', 'Choose a counsellor in your team.')
  if (o.id !== st.owner_id) await q(`UPDATE students SET owner_id=$2, escalated=false, escalation_note=NULL, allocation_reason=$3 WHERE id=$1`, [st.id, o.id, `Moved to ${short(o.name)} by ${u.name}.`])
  return o
}
