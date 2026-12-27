import { createHmac } from 'node:crypto'
import { soon } from './next.js'
import { type Q, type Db, asRole } from './db.js'
import { audit, type Who } from './audit.js'
import { hmac, open, safeEqual, seal } from './crypto.js'
import { maskEmail, maskPhone, normaliseEmail, normalisePhone, scrub } from './privacy.js'
import { callbackIn, factsIn, questionsIn } from './insight.js'
import { isOn, ran } from './auto.js'

const BROCHURE = /\b(brochure|prospectus|pamphlet|(?:course|programme|program|college) (?:details|information|info))\b/i
export const CHANNELS = ['call', 'whatsapp', 'sms', 'email', 'webchat', 'video', 'walkin'] as const
export type Channel = (typeof CHANNELS)[number]
/** Every channel is turned into this one shape before anything else happens. */
export interface InboundEvent {
  channel: Channel; body: string; externalId?: string; mode: 'live' | 'simulated'; meta?: Record<string, unknown>
  visitorId?: string
  from: { name?: string; phone?: string; email?: string; studentId?: string }; programme?: string; city?: string; source?: string
}
export async function addContact(q: Q, tenant: string, student: string, kind: 'phone' | 'email', value: string) {
  await q(
    `INSERT INTO student_contacts (tenant_id,student_id,kind,ciphertext,blind_index,masked) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (tenant_id,kind,blind_index) DO NOTHING`,
    [tenant, student, kind, seal(value, `${tenant}:${student}:${kind}`), hmac('index', `${tenant}:${kind}:${value}`), kind === 'phone' ? maskPhone(value) : maskEmail(value)],
  )
}

/** Picks the counsellor with the most free capacity, preferring one who handles the programme. */
export async function allocate(q: Q, tenant: string, programme: string) {
  // Web enquiries nobody has replied to are shared out evenly but do not use up capacity, so junk cannot fill the team.
  const rows = await q(
    `SELECT u.id, u.name, u.team_id, u.capacity, u.programmes, count(s.id)::int AS total, count(s.id) FILTER (WHERE NOT (s.source='web chat' AND s.stage='new' AND s.last_outbound_at IS NULL))::int AS load
     FROM users u LEFT JOIN students s ON s.owner_id=u.id AND s.stage NOT IN ('enrolled','lost')
     WHERE u.tenant_id=$1 AND u.role='counsellor' AND u.active AND u.accepting GROUP BY u.id ORDER BY u.name`, [tenant])
  const free = rows.filter((r) => r.load < r.capacity)
  const fits = free.filter((r) => r.programmes.some((p: string) => programme && programme.toLowerCase().startsWith(p.toLowerCase())))
  const pick = (fits.length ? fits : free).sort((a, b) => a.total / a.capacity - b.total / b.capacity)[0], full = rows.filter((r) => r.load >= r.capacity && r.programmes.some((p: string) => programme && programme.toLowerCase().startsWith(p.toLowerCase()))).map((r) => r.name.split(' ')[0] as string)
  if (!pick) return { owner: null, team: null, full, reason: 'Every counsellor is full or away. A Team Lead must assign this student.' }
  return { owner: pick.id as string, team: pick.team_id as string, full, reason: `${pick.name.split(' ')[0]} ${fits.length ? `handles ${programme.split(/[\s-]/)[0]} and has` : 'has'} the most room (${pick.load} of ${pick.capacity} students).` }
}

/** Runs inside a system-role transaction. */
export async function ingest(q: Q, tenant: string, ev: InboundEvent, who: Who) {
  if (ev.externalId) {
    const [seen] = await q(`SELECT student_id FROM interactions WHERE tenant_id=$1 AND channel=$2 AND external_id=$3`, [tenant, ev.channel, ev.externalId])
    if (seen) return { student: seen.student_id as string, created: false, repeated: true }
  }
  await q(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`intake:${tenant}`])
  const phone = ev.from.phone ? normalisePhone(ev.from.phone) : null, email = ev.from.email ? normaliseEmail(ev.from.email) : null
  let student = ev.from.studentId ?? null, created = false, matched: string | null = null
  if (!student) for (const [kind, v] of [['phone', phone], ['email', email]] as const) if (v && !student) {
    const [hit] = await q(`SELECT student_id FROM student_contacts WHERE tenant_id=$1 AND kind=$2 AND blind_index=$3`, [tenant, kind, hmac('index', `${tenant}:${kind}:${v}`)])
    if (hit) { student = hit.student_id; matched = kind }
  }
  const { clean } = scrub(ev.body.slice(0, 4000))
  const facts = ev.channel === 'call' ? [] : factsIn(clean)
  const on = isOn((await q(`SELECT rules_off FROM tenants WHERE id=$1`, [tenant]))[0]?.rules_off ?? [])
  if (!student) {
    const programme = scrub((ev.programme ?? '').slice(0, 60)).clean || facts.find((f) => f.field === 'programme')?.value || ''
    const a = on('assign') ? await allocate(q, tenant, programme) : { owner: null, team: null, full: [], reason: 'Sharing out is switched off. A Team Lead must assign this student.' }
    const [s] = await q(
      `INSERT INTO students (tenant_id,name,city,programme,source,owner_id,team_id,allocation_reason) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [tenant, scrub((ev.from.name || 'New enquiry').slice(0, 80)).clean, scrub((ev.city ?? '').slice(0, 60)).clean, programme, ev.source ?? ev.channel, a.owner, a.team, a.reason])
    student = s.id as string; created = true
    if (a.owner) await ran(q, tenant, 'assign', student, `Gave ${scrub((ev.from.name || 'a new student').slice(0, 80)).clean} to a counsellor. ${a.reason}`, student)
    if (a.full.length) await ran(q, tenant, 'redirect', student, `${a.full.join(' and ')} ${a.full.length === 1 ? 'is' : 'are'} full, so this student went ${a.owner ? 'to a colleague with room' : 'to the waiting list'}`, student)
  }
  // A stranger must not be able to add a number to someone's record, so contacts are added to an existing record only by staff who hold it.
  const holds = !created && matched !== null && (await q(`SELECT 1 FROM students WHERE id=$1 AND tenant_id=$2 AND ($3='manager' OR ($3='lead' AND team_id=(SELECT team_id FROM users WHERE id=$4)) OR ($3='counsellor' AND owner_id=$4))`, [student, tenant, who.role, who.id ?? null])).length > 0
  if (created || holds) {
    if (phone) await addContact(q, tenant, student!, 'phone', phone)
    if (email) await addContact(q, tenant, student!, 'email', email)
  }
  const unconfirmed = ev.visitorId && (matched !== null || (await q(`SELECT 1 FROM chat_visitors WHERE id=$1 AND unverified`, [ev.visitorId])).length > 0)
  const [i] = await q(
    `INSERT INTO interactions (tenant_id,student_id,channel,direction,body,meta,mode,external_id,visitor_id) VALUES ($1,$2,$3,'in',$4,$5,$6,$7,$8) RETURNING id`,
    [tenant, student, ev.channel, clean, JSON.stringify({ ...ev.meta, ...(unconfirmed ? { unconfirmed: true } : {}) }), ev.mode, ev.externalId ?? null, ev.visitorId ?? null])
  // A request for the brochure becomes a prepared task, so it is not also an unanswered question.
  const wantsInfo = !unconfirmed && ev.channel !== 'call' && on('brochure') && BROCHURE.test(clean), questions = questionsIn(clean).filter((x) => !(wantsInfo && x.topic === 'other' && BROCHURE.test(x.text)))
  if (!unconfirmed) for (const x of questions) await q(`INSERT INTO loops (tenant_id,student_id,kind,topic,text,source_interaction_id) VALUES ($1,$2,'question',$3,$4,$5)`, [tenant, student, x.topic, x.text.slice(0, 300), i.id])
  if (!unconfirmed) for (const f of facts) {
    const [dup] = await q(`SELECT 1 FROM facts WHERE student_id=$1 AND field=$2 AND value=$3`, [student, f.field, f.value])
    if (!dup) await q(`INSERT INTO facts (tenant_id,student_id,field,value,basis,quote,source_interaction_id) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [tenant, student, f.field, f.value, f.basis, f.quote, i.id])
  }
  const learned = unconfirmed ? 0 : facts.length, asked = unconfirmed ? 0 : questions.length
  if (learned || asked) await ran(q, tenant, 'profile', i.id, `Read ${[learned && `${learned} ${learned === 1 ? 'detail' : 'details'}`, asked && `${asked} ${asked === 1 ? 'question' : 'questions'}`].filter(Boolean).join(' and ')} from a student’s message`, student)
  if (wantsInfo) {
    const [had] = await q(`SELECT 1 AS x FROM loops WHERE student_id=$1 AND status='open' AND text LIKE 'Send the approved information%'`, [student])
    if (!had) { await q(`INSERT INTO loops (tenant_id,student_id,kind,text,due_at,source_interaction_id) VALUES ($1,$2,'promise','Send the approved information they asked for',$4,$3)`, [tenant, student, i.id, soon(4)]); await ran(q, tenant, 'brochure', i.id, 'Prepared the approved information a student asked for', student) }
  }
  if (matched) await ran(q, tenant, 'dedupe', i.id, 'Recognised a returning student and added the message to their record', student)
  const back = !unconfirmed && ev.channel !== 'call' && on('callback') ? callbackIn(clean) : null
  if (back) {
    const [had] = await q(`UPDATE loops SET due_at=$2 WHERE id=(SELECT id FROM loops WHERE student_id=$1 AND status='open' AND kind='promise' AND text ILIKE '%call%' ORDER BY due_at LIMIT 1) RETURNING id`, [student, back.due])
    if (!had) await q(`INSERT INTO loops (tenant_id,student_id,kind,text,due_at,source_interaction_id) VALUES ($1,$2,'promise','Call back, as they asked',$3,$4)`, [tenant, student, back.due, i.id])
    await ran(q, tenant, 'callback', i.id, 'Planned the call a student asked for', student)
  }
  await q(`UPDATE students SET last_inbound_at=now(), snoozed_until=NULL, programme=CASE WHEN programme='' THEN $2 ELSE programme END WHERE id=$1`, [student, (!unconfirmed && facts.find((f) => f.field === 'programme')?.value) || ''])
  await audit(q, 'educrm_system', who, { action: created ? 'student.created' : 'message.received', student, detail: { channel: ev.channel, mode: ev.mode, ...(matched ? { matched_by: matched } : {}) } })
  return { student: student!, created, repeated: false, matched }
}

/**
 * The only code that opens a stored phone number or email address. It opens one contact of one student, and the caller passes it on to the provider.
 * The caller must already have proved, under row-level security, that the staff member may contact this student.
 */
export async function addressOf(q: Q, tenant: string, student: string, kind: 'phone' | 'email') {
  const c = await asRole(q, 'educrm_gateway', 'educrm_app', async () => {
    await q(`SELECT set_config('app.student',$1,true)`, [student])
    const [row] = await q(`SELECT ciphertext, masked FROM student_contacts WHERE student_id=$1 AND kind=$2 ORDER BY created_at, id LIMIT 1`, [student, kind])
    await q(`SELECT set_config('app.student','',true)`)
    return row
  })
  return c ? { full: open(c.ciphertext, `${tenant}:${student}:${kind}`), masked: c.masked as string } : null
}
export class GatewayError extends Error {}
/** The institution's own application form reports progress. A fixed rule moves the student forward, never back. System role. */
export async function applied(q: Q, tenant: string, ev: { id: string; event: 'started' | 'submitted'; phone?: string; email?: string }, who: Who) {
  const [seen] = await q(`SELECT student_id FROM interactions WHERE tenant_id=$1 AND channel='note' AND external_id=$2`, [tenant, `form:${ev.id}`]); if (seen) return { found: true, repeated: true, moved: false }
  const phone = ev.phone ? normalisePhone(ev.phone) : null, email = ev.email ? normaliseEmail(ev.email) : null
  const [hit] = await q(`SELECT s.* FROM student_contacts k JOIN students s ON s.id=k.student_id WHERE k.tenant_id=$1 AND ((k.kind='phone' AND k.blind_index=$2) OR (k.kind='email' AND k.blind_index=$3)) LIMIT 1 FOR UPDATE OF s`, [tenant, phone && hmac('index', `${tenant}:phone:${phone}`), email && hmac('index', `${tenant}:email:${email}`)])
  if (!hit) return { found: false, repeated: false, moved: false }
  const [i] = await q(`INSERT INTO interactions (tenant_id,student_id,channel,direction,body,mode,external_id) VALUES ($1,$2,'note','internal',$3,'live',$4) RETURNING id`, [tenant, hit.id, `The application form says: application ${ev.event}.`, `form:${ev.id}`])
  const [t] = await q(`SELECT rules_off FROM tenants WHERE id=$1`, [tenant]), moved = isOn(t.rules_off)('progress') && ['new', 'contacted', 'counselling'].includes(hit.stage)
  if (moved) { await q(`UPDATE students SET stage='applied', stage_since=now() WHERE id=$1`, [hit.id]); await ran(q, tenant, 'progress', i.id, `Moved ${hit.name} to Applied, because the form reports the application ${ev.event}`, hit.id) }
  await audit(q, 'educrm_system', who, { action: 'student.updated', student: hit.id, detail: { application: ev.event, moved } })
  return { found: true, repeated: false, moved }
}

/** Meta signs the raw body with the app secret. */
export function whatsappSigned(raw: string, header: string | undefined, secret: string) {
  return !!header && safeEqual(header, `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`)
}
export function parseWhatsapp(p: any): InboundEvent[] {
  return (p?.entry ?? []).flatMap((e: any) => (e.changes ?? []).flatMap((c: any) => (c.value?.messages ?? []).map((m: any): InboundEvent => ({
    channel: 'whatsapp', mode: 'live', externalId: String(m.id), body: String(m.text?.body ?? `[${m.type}]`), source: 'whatsapp',
    from: { phone: String(m.from), name: c.value?.contacts?.find((x: any) => x.wa_id === m.from)?.profile?.name },
  }))))
}
/** Other providers post here with "t=<unix seconds>,v1=<hex HMAC of t.body>". */
export function hookSigned(raw: string, header: string | undefined, secret: string) {
  const m = header?.match(/^t=(\d+),v1=([0-9a-f]{64})$/)
  if (!m || Math.abs(Date.now() / 1000 - Number(m[1])) > 300) return false
  return safeEqual(m[2], createHmac('sha256', secret).update(`${m[1]}.${raw}`).digest('hex'))
}
export type { Db }
