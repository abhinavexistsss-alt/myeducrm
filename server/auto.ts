/** Work EduCRM does by itself. Each rule is fixed and plain, never a model. A manager can switch most of them off, and each run leaves a line. */
import type { Q, Row } from './db.js'
import { ABOUT, STALL, first, list, span } from './next.js'
import { topicLabel } from './insight.js'
import { count, GROUPS, putOff, type Filter, type Member } from './roster.js'

/** `end` says how far the rule goes alone: it changes a record, tells a person, or prepares something that a person must approve. None sends a message. */
export interface Rule { key: string; name: string; when: string; then: string; end: 'record' | 'tell' | 'prepare'; locked?: string }
export const RULES: Rule[] = [
  { key: 'dedupe', name: 'Join duplicate enquiries', when: 'A phone number or email is already on record', then: 'Adds the message to the existing student', end: 'record', locked: 'Always on. Two records for one student would split the conversation.' },
  { key: 'assign', name: 'Share out new enquiries', when: 'A new student arrives on any channel', then: 'Gives the student to the counsellor who handles that programme and has the most room', end: 'record' },
  { key: 'redirect', name: 'Pass on when someone is full', when: 'The counsellors for a programme have reached their limit', then: 'Gives the student to a colleague with room, or keeps them on the waiting list', end: 'record', locked: 'Always on while sharing out is on. A full counsellor would keep new students waiting.' },
  { key: 'notify', name: 'Tell counsellors about changes', when: 'A student is given to a counsellor or moved', then: 'Tells the new counsellor and the previous one', end: 'tell', locked: 'Always on. Nobody should find out by accident.' },
  { key: 'questions', name: 'Track open questions', when: 'A student asks something', then: 'Keeps the question open until someone answers it', end: 'record', locked: 'Always on. The daily list depends on it.' },
  { key: 'profile', name: 'Read replies into the record', when: 'A student writes on any channel', then: 'Adds clear details, such as a budget or a worry, with the words they came from', end: 'record', locked: 'Always on. Each detail shows its source and can be removed.' },
  { key: 'firstreply', name: 'Watch the first reply', when: 'A new student has waited longer than your limit for a first reply', then: 'Tells the Team Lead', end: 'tell' },
  { key: 'brochure', name: 'Prepare requested information', when: 'A student asks for a brochure or course details', then: 'Prepares the approved information for the counsellor to check and send', end: 'prepare' },
  { key: 'callback', name: 'Plan requested calls', when: 'A student writes “please call me after 6”', then: 'Adds the call to the counsellor’s list at that time', end: 'record' },
  { key: 'remember', name: 'Remember what you promise', when: 'A counsellor writes “I will call you tomorrow at 5”, or approves a note with a promise', then: 'Adds that follow-up to their list at that time', end: 'record', locked: 'Always on. A written promise must not be forgotten.' },
  { key: 'retry', name: 'Try missed calls again', when: 'Nobody answers a call', then: 'Plans another try at the student’s best time', end: 'record' },
  { key: 'escalate', name: 'Tell the lead about late work', when: 'A follow-up is more than 24 hours late', then: 'Tells the Team Lead and shows a way to move the student', end: 'tell' },
  { key: 'unanswered', name: 'Ask for missing answers', when: 'Students ask something with no approved answer', then: 'Shows the manager one request, however many students asked', end: 'tell' },
  { key: 'progress', name: 'Follow the application form', when: 'Your application form reports that a student started or finished', then: 'Moves the student to Applied', end: 'record' },
  { key: 'documents', name: 'Chase missing documents', when: 'A student has applied and papers are missing', then: 'Prepares a reminder that names the missing papers', end: 'prepare' },
  { key: 'stalled', name: 'Notice quiet students', when: 'A student stays too long at one step without a conversation', then: 'Tells the counsellor and prepares a check-in message', end: 'prepare' },
]
export const isOn = (off: string[]) => (k: string) => !!RULES.find((r) => r.key === k)?.locked || !off.includes(k)
/** Writes one line per event. The reference stops the same thing being reported twice. */
export const ran = (q: Q, tenant: string, key: string, ref: string, text: string, student: string | null = null) =>
  q(`INSERT INTO automation_runs (tenant_id,key,ref,text,student_id) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (tenant_id,key,ref) DO NOTHING`, [tenant, key, ref, text, student])

/** Looks for things that became true because time passed. Runs at most every five minutes, when somebody has EduCRM open. System role. */
export async function sweep(q: Q, tenant: string) {
  const [t] = await q(`UPDATE tenants SET swept_at=now() WHERE id=$1 AND (swept_at IS NULL OR swept_at<now()-interval '5 minutes') RETURNING rules_off, stall, reply_minutes`, [tenant])
  if (!t) return
  const on = isOn(t.rules_off), stall = { ...STALL, ...t.stall }
  /** Records what is new. Returns only the new ones, so nobody is told twice. */
  const put = async (key: string, rows: Row[]): Promise<Row[]> => { if (!rows.length) return []; const fresh = new Set((await q(`INSERT INTO automation_runs (tenant_id,key,ref,text,student_id) SELECT $1,$2,x->>'ref',x->>'text',nullif(x->>'student','')::uuid FROM jsonb_array_elements($3::jsonb) x ON CONFLICT (tenant_id,key,ref) DO NOTHING RETURNING ref`, [tenant, key, JSON.stringify(rows)])).map((r) => r.ref)); return rows.filter((r) => fresh.has(r.ref)) }
  /** One notice for each person, however many students it is about. */
  const tell = async (rows: Row[], to: (r: Row) => string[], kind: string, say: (n: number, first: string) => string) => { const m = new Map<string, Row[]>(); for (const r of rows) for (const u of to(r)) m.set(u, [...(m.get(u) ?? []), r]); for (const [u, xs] of m) await q(`INSERT INTO notices (tenant_id,user_id,student_id,kind,text,ref) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`, [tenant, u, xs.length === 1 ? xs[0].student : null, kind, say(xs.length, xs[0].name), xs[0].ref]) }
  const leads = await q(`SELECT id,team_id FROM users WHERE tenant_id=$1 AND role='lead' AND active`, [tenant]), leadOf = (r: Row) => leads.filter((l) => l.team_id === r.team_id || !r.team_id).map((l) => l.id as string)
  const bosses = await q(`SELECT id FROM users WHERE tenant_id=$1 AND role='manager' AND active`, [tenant])
  /** A team without a Team Lead must not swallow a warning: the manager gets it instead. The history names whoever was really told. */
  const above = (r: Row) => (leadOf(r).length ? leadOf(r) : bosses.map((b) => b.id as string)), toldWhom = (r: Row) => (leadOf(r).length ? 'Told the Team Lead' : bosses.length ? 'Told the manager' : 'Noticed')
  /** A rule that fails is recorded as failed, and the others still run. */
  const attempt = async (key: string, fn: () => Promise<unknown>) => {
    if (!on(key)) return
    await q('SAVEPOINT rule')
    try { await fn(); await q('RELEASE SAVEPOINT rule') } catch (e) { await q('ROLLBACK TO SAVEPOINT rule'); await q(`INSERT INTO automation_runs (tenant_id,key,ref,text,status) VALUES ($1,$2,$3,$4,'failed') ON CONFLICT DO NOTHING`, [tenant, key, `failed:${new Date().toISOString().slice(0, 13)}`, `This rule could not finish (fault ${(e as { code?: string }).code ?? 'unknown'}). It tries again in five minutes.`]) }
  }
  await attempt('firstreply', async () => tell(await put('firstreply', (await q(`SELECT s.id,s.name,s.team_id,s.created_at,u.name AS owner FROM students s LEFT JOIN users u ON u.id=s.owner_id WHERE s.tenant_id=$1 AND s.stage='new' AND s.last_outbound_at IS NULL AND s.created_at<now()-make_interval(mins => $2) LIMIT 300`, [tenant, t.reply_minutes])).map((r) => ({ ref: r.id, student: r.id, name: r.name, team_id: r.team_id, text: `${toldWhom(r)} that ${r.name} has waited ${span((Date.now() - +new Date(r.created_at)) / 3600_000)} for a first reply${r.owner ? ` from ${first(r.owner)}` : ''}` }))), above, 'firstreply', (n, who) => n === 1 ? `${who} is still waiting for a first reply.` : `${n} new students are still waiting for a first reply.`))
  await attempt('escalate', async () => tell(await put('escalate', (await q(`SELECT l.id,l.due_at,s.id AS student,s.name,s.team_id,u.name AS owner FROM loops l JOIN students s ON s.id=l.student_id LEFT JOIN users u ON u.id=s.owner_id WHERE l.tenant_id=$1 AND l.status='open' AND l.kind='promise' AND l.due_at<now()-interval '24 hours' AND s.stage NOT IN ('enrolled','lost') LIMIT 300`, [tenant])).map((r) => ({ ref: `${r.id}:${+new Date(r.due_at)}`, student: r.student, name: r.name, team_id: r.team_id, text: `${toldWhom(r)} that ${r.owner ? `${first(r.owner)}’s` : 'a'} follow-up with ${r.name} is over a day late` }))), above, 'escalate', (n, who) => n === 1 ? `The follow-up with ${who} is over a day late.` : `${n} follow-ups are over a day late.`))
  await attempt('stalled', async () => tell(await put('stalled', (await q(`SELECT id,name,stage,stage_since,owner_id FROM students WHERE tenant_id=$1 AND stage_since < now() - make_interval(days => coalesce(($2::jsonb->>stage)::int,100000)) AND greatest(coalesce(last_inbound_at,created_at),coalesce(last_outbound_at,created_at))<now()-interval '3 days' AND NOT EXISTS (SELECT 1 FROM loops l WHERE l.student_id=students.id AND l.status='open') LIMIT 300`, [tenant, JSON.stringify(stall)])).map((r) => ({ ref: `${r.id}:${+new Date(r.stage_since)}`, student: r.id, name: r.name, owner: r.owner_id, text: `Prepared a check-in for ${r.name}, who has gone quiet` }))), (r) => (r.owner ? [r.owner] : []), 'stalled', (n, who) => n === 1 ? `${who} has gone quiet. A check-in is ready.` : `${n} students have gone quiet. Check-ins are ready.`))
  await attempt('unanswered', async () => put('unanswered', (await q(`SELECT l.topic, count(DISTINCT s.id)::int AS n FROM loops l JOIN students s ON s.id=l.student_id WHERE l.tenant_id=$1 AND l.status='open' AND l.kind='question' AND s.stage NOT IN ('enrolled','lost') AND NOT EXISTS (SELECT 1 FROM answers a WHERE a.tenant_id=$1 AND a.topic=l.topic AND (a.programme='' OR s.programme ILIKE a.programme||'%')) GROUP BY 1`, [tenant])).map((r) => ({ ref: `${r.topic}:${new Date().toISOString().slice(0, 10)}`, text: `Asked the manager for one answer about ${topicLabel(r.topic).toLowerCase()}, for ${r.n} waiting ${r.n === 1 ? 'student' : 'students'}` }))))
}

export interface Decision { id: string; kind: 'answer' | 'assign' | 'help' | 'late' | 'stage' | 'worry'; title: string; why: string; weight: number; students: { id: string; name: string; note: string; version: number }[]; open: Filter | null; n: number; topic?: string; to?: { id: string; name: string; room: number }; stage?: string }
/**
 * Turns the team's figures into things a person can decide. Students and names come only from rows this person may already see.
 * `open` is the exact list behind the number in the title.
 */
export function decisions(o: { topics: Row[]; team: Row[]; students: Member[]; concerns: Row[]; on: (k: string) => boolean; stall?: Record<string, number>; approves: boolean }): Decision[] {
  const out: Decision[] = [], brief = (s: Row, note: string) => ({ id: s.id as string, name: s.name as string, note, version: s.version as number }), stall = o.stall ?? STALL
  const load = new Map(o.team.map((t) => [t.id, t.load as number])), room = (t: Row) => t.capacity - (load.get(t.id) ?? 0)
  const target = (s: Row, not?: string) => {
    const xs = o.team.filter((t) => t.accepting && t.id !== not && room(t) > 0), fit = xs.filter((t) => t.programmes.some((p: string) => (s.programme ?? '').toLowerCase().startsWith(p.toLowerCase())))
    const t = (fit.length ? fit : xs).sort((a, b) => a.late - b.late || room(b) - room(a))[0]; return t && { id: t.id as string, name: t.name as string, room: room(t) }
  }
  if (o.on('unanswered')) for (const t of o.topics.filter((x) => x.unanswerable > 0 && x.topic !== 'other').slice(0, 3)) out.push({ id: `answer:${t.topic}`, kind: 'answer', topic: t.topic, n: t.unanswerable, open: { topic: t.topic, noanswer: true }, weight: Math.min(94, 60 + t.unanswerable * 3), students: [], title: `${t.unanswerable} ${t.unanswerable === 1 ? 'student is' : 'students are'} waiting for an answer about ${ABOUT[t.topic]}`, why: `No answer is approved, so counsellors cannot reply.${o.approves ? '' : ' Your manager has this request.'} One student wrote: “${t.example}”` })
  const free = o.students.filter(GROUPS.unassigned.has)
  if (free.length) { const to = target(free[0]); out.push({ id: 'assign', kind: 'assign', weight: 95, to, n: free.length, open: { group: 'unassigned' }, title: `${free.length} ${free.length === 1 ? 'student has' : 'students have'} no counsellor`, why: to ? `${first(to.name)} handles this and has room for ${to.room} more.` : 'Every counsellor is full or paused.', students: free.slice(0, 5).map((s) => brief(s, s.programme)) }) }
  for (const s of o.students.filter(GROUPS.help.has).slice(0, 4)) out.push({ id: `help:${s.id}`, kind: 'help', weight: 90, n: 1, open: null, to: target(s, s.owner_id), title: `${s.owner ? first(s.owner) : 'Someone'} needs help with ${s.name}`, why: s.escalation_note ?? '', students: [brief(s, s.programme)] })
  if (o.on('escalate')) for (const t of o.team) {
    const mine = o.students.filter((s) => s.owner_id === t.id && GROUPS.overdue.has(s))
    if (!mine.length) continue
    const pick = mine.slice(0, 3), to = target(pick[0], t.id)
    out.push({ id: `late:${t.id}`, kind: 'late', weight: 50 + mine.length * 5, to, n: mine.length, open: { group: 'overdue', owner: t.id }, title: `${first(t.name)} has ${mine.length} ${mine.length === 1 ? 'follow-up' : 'follow-ups'} ${mine.some((s) => s.dropped) ? 'to check' : mine.some(putOff) ? 'late or put off' : 'over a day late'}`, why: `${first(t.name)} looks after ${t.load} students, with room for ${t.capacity}.${to ? ` ${first(to.name)} has fewer late and room for ${to.room}.` : ''}`, students: pick.map((s) => brief(s, s.dropped ? `${s.dropped}, closed late and nobody contacted the student` : putOff(s) ? `${s.promise}, moved ${s.moves} times, first due ${span((Date.now() - +new Date(s.first_due)) / 3600_000)} ago` : `${s.promise}, ${span((Date.now() - +new Date(s.due_at)) / 3600_000)} late${s.tries > 1 ? `, tried ${s.tries} times` : ''}`)) })
  }
  const slow = Object.keys(stall).map((k) => { const all = o.students.filter((s) => s.stage === k && GROUPS.quiet.has(s)); return { k, all, xs: all.filter((s) => !/^Check in/.test(s.promise ?? '')) } }).sort((a, b) => b.xs.length - a.xs.length)[0]
  if (slow?.xs.length > 1) { const done = slow.all.length - slow.xs.length; out.push({ id: `stage:${slow.k}`, kind: 'stage', stage: slow.k, weight: 40 + slow.xs.length, n: slow.all.length, open: { group: 'quiet', stage: slow.k }, title: `${slow.all.length} students are stuck at ${slow.k[0].toUpperCase()}${slow.k.slice(1)}`, why: `Each has been there more than ${stall[slow.k]} days and gone quiet. A check-in message is ready for each one.${done ? ` ${done} already ${done === 1 ? 'has' : 'have'} a check-in planned.` : ''}`, students: slow.xs.slice(0, 5).map((s) => brief(s, `${span((Date.now() - +new Date(s.stage_since)) / 3600_000)} here, with ${first(s.owner ?? 'nobody')}`)) }) }
  if (o.concerns[0]?.n > 2) out.push({ id: 'worry', kind: 'worry', weight: 30, n: o.concerns[0].n, open: { worry: o.concerns[0].value }, title: `${o.concerns[0].value} is the most common worry`, why: `${o.concerns[0].n} students mention it.${o.concerns[1] ? ` Next is ${o.concerns[1].value.toLowerCase()}, with ${o.concerns[1].n}.` : ''} A clear approved answer helps every counsellor.`, students: [] })
  return out.sort((a, b) => b.weight - a.weight)
}
export interface Alert { group: string; n: number; text: string }
/** The parts of the sentence that opens the day. Each one leads to exactly the students it counts. */
export function alerts(rows: Member[], own = false): Alert[] {
  const n = count(rows), say: [string, string, string][] = [['late', 'promise is late', 'promises are late'], ['unanswered', 'student is waiting for an answer', 'students are waiting for answers'], ['first', 'new enquiry needs a first reply', 'new enquiries need a first reply'], own ? ['help', 'student is waiting for your Team Lead’s help', 'students are waiting for your Team Lead’s help'] : ['help', 'student needs your help', 'students need your help'], ['papers', 'application is missing papers', 'applications are missing papers'], ['quiet', 'student has gone quiet', 'students have gone quiet']]
  return say.flatMap(([group, one, many]) => (n[group] ? [{ group, n: n[group], text: n[group] === 1 ? one : many }] : []))
}
export const opening = (rows: Member[]) => { const xs = alerts(rows).filter((a) => a.group !== 'help').map((a) => `${a.n} ${a.text}`); return xs.length ? `${list(xs.slice(0, 3))}.` : 'Nobody is waiting for you.' }
