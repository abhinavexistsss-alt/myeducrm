/** The team: figures, decisions, moving students, automations and approved answers. A team lead sees one team, a manager sees all. */
import { z } from 'zod'
import { asRole, type Q, type Row } from './db.js'
import { Blocked, text, uuid, type C, type Shared } from './http.js'
import { count, GROUPS, isActive, pick, type Member } from './roster.js'
import { alerts, decisions, opening, RULES } from './auto.js'
import { scrub } from './privacy.js'
import { TOPICS, topicLabel } from './insight.js'
import { TEAM_ASKS } from './assist.js'
import { STALL } from './next.js'
import { forChange, give, named, RECENT, STAGES } from './routes-students.js'

const top = (xs: (string | null)[], key: string, n: number) => { const m = new Map<string, number>(); for (const x of xs) if (x) m.set(x, (m.get(x) ?? 0) + 1); return [...m].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, n).map(([k, v]) => ({ [key]: k, n: v })) as Row[] }
const APPLIED = ['applied', 'offered', 'enrolled']
/** Every figure is counted from the same rows that the lists show. Nothing is counted a second way. */
export async function figures(c: C, q: Q, rows: Member[]) {
  const u = c.get('user'), active = rows.filter(isActive), days = (r: Row) => (Date.now() - +new Date(r.stage_since)) / 864e5
  const people = await q(`SELECT u.id,u.name,u.capacity,u.accepting,u.programmes,u.team_id,t.name AS team FROM users u LEFT JOIN teams t ON t.id=u.team_id WHERE u.role='counsellor' AND u.active AND ($1='manager' OR u.team_id=$2) ORDER BY u.name`, [u.role, u.team_id])
  const topics = [...new Set(active.flatMap((r) => r.topics))].map((topic) => { const asks = active.flatMap((r) => r.asks.filter((a) => a.topic === topic)).sort((a, b) => +new Date(a.at) - +new Date(b.at)); return { topic, label: topicLabel(topic), students: pick(rows, { topic }).length, unanswerable: pick(rows, { topic, noanswer: true }).length, oldest: asks[0].at, example: asks.at(-1)!.text } }).sort((a, b) => b.students - a.students || (a.topic < b.topic ? -1 : 1))
  const share = (key: 'source' | 'programme', n: number) => top(rows.map((r) => r[key]), key, n).map((x) => ({ ...x, applied: rows.filter((r) => r[key] === x[key] && APPLIED.includes(r.stage)).length }))
  const teams = await q(`SELECT t.id,t.name,(SELECT string_agg(name,', ') FROM users WHERE team_id=t.id AND role='lead' AND active) AS lead FROM teams t WHERE ($1='manager' OR t.id=$2) ORDER BY t.name`, [u.role, u.team_id])
  return {
    stages: STAGES.flatMap((stage) => { const xs = pick(rows, { stage }); return xs.length ? [{ stage, n: xs.length, stalled: xs.filter(GROUPS.long.has).length, days: Math.round((xs.reduce((n, r) => n + days(r), 0) / xs.length) * 10) / 10 }] : [] }),
    team: people.map((p): Row => { const mine = pick(rows, { owner: p.id }), n = count(mine); return { ...p, load: n.active, late: n.late, questions: n.unanswered, untouched: n.first, quiet: n.quiet, help: n.help, enrolled: mine.filter((r) => r.stage === 'enrolled').length, applied: mine.filter((r) => APPLIED.includes(r.stage)).length, all: mine.length } }),
    teams: teams.map((t): Row => { const xs = pick(rows, { team: t.id }), n = count(xs); return { ...t, load: n.active, late: n.late, unanswered: n.unanswered, help: n.help, counsellors: people.filter((p) => p.team_id === t.id).length, enrolled: xs.filter((r) => r.stage === 'enrolled').length, all: xs.length } }),
    topics: topics as Row[],
    concerns: [...new Set(active.flatMap((r) => r.worries))].map((value) => ({ value, n: pick(rows, { worry: value }).length })).sort((a, b) => b.n - a.n || (a.value < b.value ? -1 : 1)).slice(0, 5) as Row[],
    lost: top(rows.filter((r) => r.stage === 'lost').map((r) => r.lost_reason), 'reason', 4),
    channels: await q(`SELECT channel, count(*)::int AS n FROM interactions WHERE channel<>'note' GROUP BY 1 ORDER BY 2 DESC`),
    sources: share('source', 6), programmes: share('programme', 8), counts: count(rows),
    totals: { active: active.length, escalated: rows.filter(GROUPS.help.has).length, unassigned: rows.filter(GROUPS.unassigned.has).length } as Row,
  }
}

export function teamRoutes(k: Shared) {
  const { route, tx, settings, body, roster, disclose } = k
  route('GET /overview', async (c) => { const u = c.get('user'); await k.sweep(u.tenant_id); return c.json(await tx(c, async (q, log) => {
    const set = await settings(q), all = await roster(q, set), rows = all.filter(isActive), o = await figures(c, q, all)
    const decide = decisions({ topics: o.topics, team: o.team, concerns: o.concerns, students: rows, on: set.on, stall: set.stall, approves: u.role === 'manager' || set.leads })
    const recent = await q(RECENT)
    await disclose(c, q, log, [...new Set([...decide.flatMap((d) => d.students.map((x) => x.id)), ...named(recent)])], 'decisions')
    return { ...o, decisions: decide, alerts: alerts(rows), opening: opening(rows), runs: recent, asks: TEAM_ASKS, late: o.counts.late, stuck: o.counts.quiet, approves: u.role === 'manager' || set.leads }
  })) })
  /** One counsellor's own results. Nobody is ranked against a colleague. */
  route('GET /results', async (c) => c.json(await tx(c, async (q) => {
    const u = c.get('user'), set = await settings(q), rows = await roster(q, set, u.role === 'counsellor' ? u.id : null), n = count(rows)
    const [w] = await q(`SELECT (SELECT count(DISTINCT student_id)::int FROM interactions WHERE actor_id=$1 AND at>now()-interval '7 days') AS helped, (SELECT count(*)::int FROM interactions WHERE actor_id=$1 AND direction='out' AND at>now()-interval '7 days') AS sent, (SELECT count(*)::int FROM loops WHERE closed_by=$1 AND closed_at>now()-interval '7 days') AS closed, (SELECT count(*)::int FROM loops WHERE closed_by=$1 AND closed_at>now()-interval '7 days' AND kind='promise' AND closed_at<=due_at) AS kept, (SELECT count(*)::int FROM loops WHERE closed_by=$1 AND closed_at>now()-interval '7 days' AND kind='promise') AS promises`, [u.id])
    const [me] = await asRole(q, 'educrm_system', 'educrm_app', () => q(`SELECT u.capacity,u.accepting,t.name AS team,(SELECT string_agg(name,', ') FROM users l WHERE l.team_id=u.team_id AND l.role='lead' AND l.active) AS lead FROM users u LEFT JOIN teams t ON t.id=u.team_id WHERE u.id=$1`, [u.id]))
    return { week: w, counts: n, stages: STAGES.map((stage) => ({ stage, n: pick(rows, { stage }).length })), all: rows.length, applied: rows.filter((r) => APPLIED.includes(r.stage)).length, enrolled: rows.filter((r) => r.stage === 'enrolled').length, ...me }
  })))

  route('POST /team/move', async (c) => {
    const b = z.strictObject({ students: z.array(uuid).min(1).max(10), to: uuid, versions: z.record(uuid, z.number().int()).default({}) }).parse(body(c)), ids = [...new Set(b.students)].sort() // Always in the same order, so two moves cannot block each other.
    return c.json(await tx(c, async (q, log) => {
      let name = ''; const from = new Set<string>()
      for (const id of ids) { const st = await forChange(k, c, q, id, b.versions[id]); if (st.owner_id) from.add(st.owner_id); name = (await give(c, q, st, b.to)).name; await log({ action: 'student.updated', student: st.id, detail: { reassigned: true } }) }
      return { moved: ids.length, to: name, told: from.size ? 'The counsellors on both sides were told.' : `${name.split(' ')[0]} was told.` }
    }))
  })
  /** Puts a check-in at the top of each counsellor's list. Nothing is sent to a student until a counsellor sends it. */
  route('POST /team/check-ins', async (c) => {
    const u = c.get('user'), b = z.strictObject({ stage: z.enum(Object.keys(STALL) as [string, ...string[]]) }).parse(body(c))
    return c.json(await tx(c, async (q, log) => {
      const rows = pick(await roster(q, await settings(q)), { group: 'quiet', stage: b.stage }).filter((r) => r.owner_id && !/^Check in/.test(r.promise ?? '')).slice(0, 10)
      for (const r of rows) { await q(`INSERT INTO loops (tenant_id,student_id,kind,text,due_at) VALUES ($1,$2,'promise',$3,now()+interval '6 hours')`, [u.tenant_id, r.id, `Check in, asked by ${u.name.split(' ')[0]}`]); await log({ action: 'student.updated', student: r.id, detail: { check_in: true } }) }
      return { planned: rows.length }
    }))
  })
  route('PATCH /team/:id', async (c) => { const b = z.strictObject({ accepting: z.boolean() }).parse(body(c)); return c.json(await tx(c, async (q, log) => {
    const [r] = uuid.safeParse(c.req.param('id')).success ? await q(`UPDATE users SET accepting=$2 WHERE id=$1 AND role='counsellor' RETURNING name`, [c.req.param('id'), b.accepting]) : []
    if (!r) throw new Blocked(404, 'not_found', 'This counsellor is not in your team.')
    await log({ action: 'team.updated', detail: { counsellor: r.name, accepting: b.accepting } }); return { ok: true }
  })) })

  route('GET /automations', async (c) => c.json(await tx(c, async (q, log) => {
    const recent = await q(RECENT); await disclose(c, q, log, [...new Set(named(recent))], 'automations')
    const { on } = await settings(q), n = await q(`SELECT key, count(*)::int AS n, count(*) FILTER (WHERE status='failed')::int AS failed, max(at) AS last FROM automation_runs WHERE at>now()-interval '7 days' GROUP BY 1`)
    return { rules: RULES.map((r) => { const x = n.find((y) => y.key === r.key); return { ...r, on: on(r.key), runs: x?.n ?? 0, failed: x?.failed ?? 0, last: x?.last ?? null } }), runs: recent }
  })))
  route('GET /automations/:key', async (c) => c.json(await tx(c, async (q, log) => {
    const at = Math.min(500, Math.max(0, Number.parseInt(c.req.query('page') ?? '0') || 0)), runs = await q(`SELECT r.id,r.text,r.at,r.status,r.student_id FROM automation_runs r WHERE r.key=$1 AND r.at>now()-interval '7 days' ORDER BY r.at DESC, r.id LIMIT 20 OFFSET $2`, [c.req.param('key'), at * 20]), [all] = await q(`SELECT count(*)::int AS n FROM automation_runs WHERE key=$1 AND at>now()-interval '7 days'`, [c.req.param('key')])
    await disclose(c, q, log, [...new Set(named(runs))], 'automation history'); return { runs, total: all.n, page: at, size: 20 }
  })))
  route('PATCH /automations/:key', async (c) => {
    const u = c.get('user'), b = z.strictObject({ on: z.boolean() }).parse(body(c)), r = RULES.find((x) => x.key === c.req.param('key'))
    if (!r) throw new Blocked(404, 'not_found', 'No such automation.')
    if (r.locked) throw new Blocked(400, 'locked', r.locked)
    return c.json(await tx(c, async (q, log) => { await asRole(q, 'educrm_system', 'educrm_app', () => q(`UPDATE tenants SET rules_off=CASE WHEN $3 THEN array_remove(rules_off,$2) ELSE array_append(array_remove(rules_off,$2),$2) END WHERE id=$1`, [u.tenant_id, r.key, b.on])); await log({ action: 'automation.changed', detail: { rule: r.name, on: b.on } }); return { ok: true } }))
  })

  route('GET /answers', async (c) => c.json(await tx(c, (q) => q(`SELECT a.id,a.topic,a.programme,a.title,a.body,a.updated_at,u.name AS approved_by FROM answers a LEFT JOIN users u ON u.id=a.approved_by ORDER BY a.updated_at DESC, a.title`))))
  route('POST /answers', async (c) => {
    const u = c.get('user'), p = z.strictObject({ id: uuid.optional(), topic: z.enum(Object.keys(TOPICS) as [string, ...string[]]), programme: z.string().max(40).default(''), title: text(100), body: text(1200), check: z.literal(true).optional() }).parse(body(c))
    return c.json(await tx(c, async (q, log) => {
      if (u.role !== 'manager' && !(await settings(q)).leads) throw new Blocked(403, 'role', 'Your manager approves answers. They can allow Team Leads to do it on the Institution page.', { action: 'access.role', detail: { route: 'POST /answers' } })
      if (p.check && scrub(p.body).found) return { hidden: scrub(p.body).clean }
      const b = { ...p, title: scrub(p.title).clean, body: scrub(p.body).clean }
      if (b.id) await q(`UPDATE answers SET topic=$2,programme=$3,title=$4,body=$5,approved_by=$6,updated_at=now() WHERE id=$1`, [b.id, b.topic, b.programme, b.title, b.body, u.id])
      else await q(`INSERT INTO answers (tenant_id,topic,programme,title,body,approved_by) VALUES ($1,$2,$3,$4,$5,$6)`, [u.tenant_id, b.topic, b.programme, b.title, b.body, u.id])
      const waiting = pick(await roster(q, await settings(q)), { topic: b.topic }).filter((r) => (r.programme ?? '').toLowerCase().startsWith(b.programme.toLowerCase())), who = waiting.sort((a, z) => (a.name < z.name ? -1 : 1)).slice(0, 6).map((r) => ({ id: r.id, name: r.name, owner: r.owner }))
      try { await disclose(c, q, log, who.map((r) => r.id), 'waiting for an answer') } catch (e) { if (!(e instanceof Blocked)) throw e; who.length = 0 } // The answer is still saved. Only the names are left out.
      await log({ action: 'answer.approved', detail: { title: b.title, waiting: waiting.length } }); return { waiting: waiting.length, who }
    }))
  })
}
