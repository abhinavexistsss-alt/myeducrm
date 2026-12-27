/** Sends one message or starts one call, and keeps an honest record of what the outside service said. */
import type { Row, Q } from './db.js'
import { asRole } from './db.js'
import { hmac, open } from './crypto.js'
import { maskEmail, maskPhone, scrub } from './privacy.js'
import { addressOf, GatewayError, type Channel } from './gateway.js'
import { chosen, missing, ProviderError, withKeys, type Outgoing, type Status } from './providers.js'

export const RANK: Record<Status, number> = { queued: 0, unsure: 1, simulated: 1, accepted: 2, sent: 3, delivered: 4, read: 5, failed: 6 }
export const hookToken = (tenant: string, channel: string, n = 0) => hmac('hook-url', `${tenant}:${channel}:${n}`).slice(0, 43)
export const hookUrl = (tenant: string, intake: string, channel: string, row?: Row | null) => { const p = chosen(channel, row), base = (process.env.PUBLIC_URL ?? '').replace(/\/+$/, ''); return p?.hook && base ? (p.hook === 'whatsapp' ? `${base}/api/hooks/whatsapp/${intake}` : `${base}/api/hooks/${p.hook}/${intake}/${hookToken(tenant, channel, row?.settings?.n ?? 0)}`) : null }
/** The institution's own credentials for one channel. They are opened only for the moment of use. */
export const keysOf = (tenant: string, channel: string, row?: Row | null) => (row?.keys ? (JSON.parse(open(row.keys, `${tenant}:${channel}:keys`)) as Record<string, string>) : null)
/** One set of credentials on the server belongs to one institution. With several, EDUCRM_INSTITUTION names it, so no other can send with them. System role. */
export async function ownsProviders(q: Q, tenant: string) {
  if (process.env.EDUCRM_INSTITUTION) return process.env.EDUCRM_INSTITUTION === tenant
  const [n] = await q(`SELECT count(*)::int AS n, bool_or(id=$1) AS mine FROM tenants WHERE NOT is_sandbox AND NOT test_mode`, [tenant]); return n.n === 1 && n.mine
}
export type State = 'not_configured' | 'configured' | 'connected' | 'tested' | 'live' | 'failed' | 'simulated'
export const STATE_NAME: Record<State, string> = { not_configured: 'Not configured', configured: 'Configured', connected: 'Connected', tested: 'Test passed', live: 'Live', failed: 'Failed', simulated: 'Simulated' }
export interface Line { channel: Channel; state: State; usable: boolean; why: string }
/** Where every channel really stands. `pretend` is a practice or test institution, whose students are invented and must not be contacted. System role. */
export async function lines(q: Q, tenant: string, pretend: boolean): Promise<Line[]> {
  const rows = await q(`SELECT * FROM integrations WHERE tenant_id=$1`, [tenant]), own = await ownsProviders(q, tenant)
  return (['whatsapp', 'email', 'call', 'sms', 'video'] as const).map((channel): Line => {
    if (pretend) return { channel, state: 'simulated', usable: true, why: 'These students are invented, so nothing leaves EduCRM.' }
    const r = rows.find((x) => x.provider === channel), p = chosen(channel, r), state: State = (r?.via && p.id !== 'gmail' ? !r.keys : missing(p).length || !own || (p.id === 'gmail' && !r?.secret)) ? 'not_configured' : r?.health_ok === false ? 'failed' : r?.live ? 'live' : r?.tested_at ? 'tested' : r?.health_ok ? 'connected' : 'configured'
    return { channel, state, usable: state === 'live', why: state === 'live' ? `${p.name} is connected.` : state === 'failed' ? r!.error ?? `${p.name} failed its last check.` : `${p.name} is not switched on yet. Ask your manager, or use another channel.` }
  }).concat([{ channel: 'webchat', state: 'live', usable: true, why: 'Part of EduCRM.' }, { channel: 'walkin', state: 'live', usable: true, why: 'Recorded at the front desk.' }])
}
export interface Ready { delivery: string; send: (() => Promise<Outcome>) | null }
export interface Outcome { status: Status; provider: string; account: string | null; to: string; ref: string | null; next: string; error?: string; shown?: string; thread?: string | null }
const history = `history || jsonb_build_array(jsonb_build_object('status',$2::text,'at',now(),'by',$3::text))`
/** Moves a delivery forward. An older or repeated report changes nothing. System role. */
export async function report(q: Q, id: string, status: Status, by: string, x: { error?: string | null; refs?: string[]; thread?: string | null; seconds?: number | null } = {}): Promise<Row & { fresh: boolean } | null> {
  const [d] = await q(`SELECT * FROM deliveries WHERE id=$1 FOR UPDATE`, [id])
  if (!d) return null
  const fresh = RANK[status] > RANK[d.status as Status] && !(status === 'failed' && ['delivered', 'read'].includes(d.status))
  const refs = [...new Set([...d.refs, ...(x.refs ?? [])])]
  if (!fresh) { if (refs.length > d.refs.length) await q(`UPDATE deliveries SET refs=$2 WHERE id=$1`, [id, refs]); return { ...d, fresh: false } }
  const [n] = await q(`UPDATE deliveries SET status=$2, error=$4, refs=$5, thread=coalesce($6,thread), seconds=coalesce($7,seconds), updated_at=now(), history=${history} WHERE id=$1 RETURNING *`, [id, status, by, x.error ? scrub(x.error).clean : null, refs, x.thread ?? null, x.seconds ?? null])
  return { ...n, fresh: true }
}
/** A message that never arrived must not be forgotten: the counsellor is told and it goes back on their list. System role. */
export async function undelivered(q: Q, d: Row, why: string) {
  const [s] = await q(`SELECT id,name,owner_id FROM students WHERE id=$1`, [d.student_id]); if (!s) return
  const what = d.provider === 'Exotel calls' ? 'call' : 'message'
  if (s.owner_id) await q(`INSERT INTO notices (tenant_id,user_id,student_id,kind,text,ref) VALUES ($1,$2,$3,'failed',$4,$5) ON CONFLICT DO NOTHING`, [d.tenant_id, s.owner_id, s.id, `Your ${what} to ${s.name} did not get through. ${why}`, d.id])
  if (what === 'message') await q(`INSERT INTO loops (tenant_id,student_id,kind,text,due_at,source_interaction_id) SELECT $1,$2,'promise','Send again: the last message did not arrive',now()+interval '10 minutes',$3 WHERE NOT EXISTS (SELECT 1 FROM loops WHERE student_id=$2 AND source_interaction_id=$3 AND kind='promise' AND text LIKE 'Send again%')`, [d.tenant_id, s.id, d.interaction_id])
}
export interface Ask { tenant: string; intake: string; pretend: boolean; user: string; student: Row; channel: Channel; text: string; interaction: string; settings?: Row }
/**
 * Runs in the staff member's own transaction, after row-level security has shown that this is their student.
 * It writes the delivery first, so a crash can never leave a message without a trace. The outside service is called only after that is saved.
 */
export async function prepare(q: Q, a: Ask): Promise<Ready & { to: string }> {
  const put = async (provider: string, account: string | null, to: string, status: Status) => (await q(`INSERT INTO deliveries (tenant_id,student_id,interaction_id,actor_id,provider,account,sent_to,status,history) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::text,jsonb_build_array(jsonb_build_object('status',$8::text,'at',now(),'by','EduCRM'))) RETURNING id`, [a.tenant, a.student.id, a.interaction, a.user, provider, account, to, status]))[0].id as string
  if (a.channel === 'webchat') return { to: 'their open chat window', delivery: await put('EduCRM web chat', null, 'web chat', 'sent'), send: null }
  let channel = a.channel, line = a.pretend ? null : (await asRole(q, 'educrm_system', 'educrm_app', () => lines(q, a.tenant, false)))
  const at = line?.find((l) => l.channel === channel)
  if (at && !at.usable) throw new GatewayError(at.why)
  // A meeting needs a way to reach the student: email first, then WhatsApp.
  const carrier = channel === 'video' && line ? (['email', 'whatsapp'] as const).filter((k) => line!.find((l) => l.channel === k)?.usable) : []
  if (channel === 'video' && line && !carrier.length) throw new GatewayError('A meeting link must be sent by email or WhatsApp, and neither is switched on.')
  let via: Channel = channel, who = null as Awaited<ReturnType<typeof addressOf>>
  for (const k of channel === 'video' && line ? carrier : [channel]) { via = k; who = await addressOf(q, a.tenant, a.student.id, k === 'email' ? 'email' : 'phone'); if (who) break }
  if (!who) throw new GatewayError(`This student has no ${via === 'email' ? 'email address' : 'phone number'} on file.`)
  if (a.pretend) return { to: who.masked, delivery: await put('Simulated', null, who.masked, 'simulated'), send: null }
  const x = await asRole(q, 'educrm_system', 'educrm_app', async () => ({ rows: await q(`SELECT * FROM integrations WHERE tenant_id=$1`, [a.tenant]), me: (await q(`SELECT phone_sealed FROM users WHERE id=$1`, [a.user]))[0], last: (await q(`SELECT max(at) FILTER (WHERE channel='whatsapp' AND direction='in' AND mode='live')>now()-interval '24 hours' AS free FROM interactions WHERE student_id=$1`, [a.student.id]))[0], thread: (await q(`SELECT thread FROM deliveries WHERE student_id=$1 AND provider='Gmail' AND thread IS NOT NULL ORDER BY at DESC LIMIT 1`, [a.student.id]))[0], reply: (await q(`SELECT meta->>'mid' AS mid FROM interactions WHERE student_id=$1 AND channel='email' AND direction='in' AND meta ? 'mid' ORDER BY at DESC LIMIT 1`, [a.student.id]))[0]?.mid }))
  const row = (k: string) => x.rows.find((r) => r.provider === k), p = chosen(channel, row(channel)), by = chosen(via, row(via)), id = await put(by.name, row(via)?.account ?? by.account(), who.masked, 'queued') // A meeting link is delivered by email or WhatsApp, and that service reports on it.
  const make = (k: Channel, text: string): Outgoing => ({ id, to: who!.full, name: String(a.student.name).split(' ')[0], text, subject: 'From the admissions office', free: !!x.last?.free, agent: x.me?.phone_sealed ? open(x.me.phone_sealed, `${a.tenant}:${a.user}:staff`) : null, thread: x.thread?.thread, settings: { ...row(k)?.settings, reply: x.reply, ...a.settings }, secret: row(k)?.secret ? open(row(k)!.secret, `${a.tenant}:${k}`) : null, account: row(k)?.account, hook: hookUrl(a.tenant, a.intake, k, row(k)) ?? '' })
  return { to: who.masked, delivery: id, send: async () => {
    const base = { provider: p.name, account: row(channel)?.account ?? p.account(), to: who!.masked }
    try {
      const r = await withKeys(keysOf(a.tenant, channel, row(channel)), () => p.send(make(channel, a.text)))
      if (channel !== 'video') return { ...base, status: r.status, ref: r.refs[0] ?? null, next: r.next, shown: r.shown, thread: r.thread }
      const text = `${a.text}\n\nJoin the video session: ${r.thread}`, sent = await withKeys(keysOf(a.tenant, via, row(via)), () => by.send(make(via, text)))
      return { ...base, provider: `${p.name}, sent by ${by.name}`, status: sent.status, ref: sent.refs[0] ?? null, next: sent.next, shown: text, thread: sent.thread }
    } catch (e) {
      if (!(e instanceof ProviderError)) { console.error('send', (e as Error).name); return { ...base, status: 'unsure', ref: null, next: 'Check the provider before you send it again.', error: 'EduCRM had a fault while sending, so it is not known whether this went out.' } }
      return { ...base, status: e.unsure ? 'unsure' : 'failed', ref: null, next: e.unsure ? 'Check the provider before you send it again.' : 'Nothing was sent. Fix the reason above, or use another channel.', error: e.message }
    }
  } }
}
export const maskTarget = (channel: string, to: string) => (channel === 'email' ? maskEmail(to) : maskPhone(to))
