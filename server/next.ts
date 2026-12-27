/**
 * Decides the next step for a student. Fixed rules over the student's own record: no model, no waiting, the same answer every time.
 * Every step says why it is there and points to the conversation it comes from.
 */
import { topicLabel } from './insight.js'
import type { Row } from './db.js'

export interface Loop { id: string; student_id?: string; kind: 'question' | 'promise'; topic: string; text: string; due_at: any; opened_at: any; source_interaction_id: string | null }
export interface Approved { id: string; topic: string; programme: string; title: string; body: string }
export interface Fact { field: string; value: string; basis: string; quote: string | null; source_interaction_id: string | null }
export interface Next { kind: 'late' | 'new' | 'question' | 'holding' | 'documents' | 'offer' | 'stalled' | 'waiting' | 'planned' | 'quiet'; title: string; why: string; by: 'call' | 'message' | 'none'; channel: string; draft: string; closes: string[]; source: string | null; points: { say: string; source: string | null }[]; score: number }
export interface Input { s: Row; loops: Loop[]; answers: Approved[]; facts?: Fact[]; docs?: string[]; on?: (rule: string) => boolean; now?: number; stall?: Record<string, number> }

/** Days a student may stay at a step before EduCRM asks someone to check in. */
export const STALL: Record<string, number> = { contacted: 5, counselling: 10, applied: 10, offered: 7 }
export const DOCS = ['Class 10 marksheet', 'Class 12 marksheet', 'Degree marksheet', 'Photo', 'Identity proof']
export const docsFor = (programme: string) => (/^mba/i.test(programme) ? DOCS : DOCS.filter((d) => d !== 'Degree marksheet'))

const H = 3600_000
export const first = (name: string) => name.split(' ')[0]
export const span = (h: number) => (h < 1 ? 'less than an hour' : h < 1.5 ? '1 hour' : h < 48 ? `${Math.round(h)} hours` : `${Math.round(h / 24)} days`)
export const list = (xs: string[]) => new Intl.ListFormat('en-IN', { type: 'conjunction' }).format(xs)
/** How a topic is named inside a sentence to a student. */
export const ABOUT: Record<string, string> = { instalments: 'paying in instalments', scholarship: 'scholarships', placements: 'placements', hostel: 'the hostel', eligibility: 'eligibility', deadline: 'dates', documents: 'documents', visit: 'a campus visit', curriculum: 'the course', fees: 'fees', other: 'your question' }
const low = (t: string) => (t[0] ?? '').toLowerCase() + t.slice(1)
export const answerFor = (answers: Approved[], topic: string, programme: string) =>
  answers.filter((a) => a.topic === topic && (!a.programme || programme.toLowerCase().startsWith(a.programme.toLowerCase()))).sort((a, b) => b.programme.length - a.programme.length)[0]
export const isCall = (t: string) => /\b(call|ring|phone|speak|ask|talk|check in)\b/i.test(t) && !/^\s*(send|share|email|check that)\b/i.test(t)

export function nextFor({ s, loops, answers, facts = [], docs = [], on = () => true, now = Date.now(), stall = STALL }: Input): Next {
  const who = first(s.name), hrs = (d: any) => (now - new Date(d).getTime()) / H, since = (d: any) => (d ? hrs(d) : 1e6)
  const qs = loops.filter((l) => l.kind === 'question'), promises = loops.filter((l) => l.kind === 'promise' && l.due_at).sort((a, b) => +new Date(a.due_at) - +new Date(b.due_at))
  const topics = [...new Set(qs.map((l) => l.topic))], ready = topics.flatMap((t) => { const a = answerFor(answers, t, s.programme); return a ? [{ t, a }] : [] }), open = topics.filter((t) => !ready.some((r) => r.t === t))
  const f = (k: string) => facts.find((x) => x.field === k), concern = f('concern'), best = f('contact_time')?.value
  const prefers = f('contact_channel')?.value.toLowerCase(), channel = prefers && ['whatsapp', 'sms', 'email'].includes(prefers) ? prefers : ['whatsapp', 'sms', 'email', 'webchat'].includes(s.last_channel) && (s.last_channel !== 'webchat' || since(s.last_inbound_at) < 24) ? s.last_channel : 'whatsapp'
  const said = ready.map((r) => r.a.body).join(' '), closes = qs.filter((l) => ready.some((r) => r.t === l.topic)).map((l) => l.id)
  const known = open.filter((t) => t !== 'other').map((t) => ABOUT[t]), checking = open.length ? `I am checking your question${known.length ? ` about ${list(known)}` : ''} with the admissions office.` : ''
  const points: Next['points'] = [
    ...qs.slice(0, 3).map((l) => { const a = answerFor(answers, l.topic, s.programme); return { say: a ? `Answer “${l.text}” ${a.body}` : `Say you are checking: “${l.text}” There is no approved answer yet.`, source: l.source_interaction_id } }),
    ...(concern && !qs.some((l) => topicLabel(l.topic) === concern.value) ? [{ say: `Ask about ${low(concern.value)}. It worries them.`, source: concern.source_interaction_id }] : []),
    ...(f('family') ? [{ say: `Include the family. ${f('family')!.value}.`, source: f('family')!.source_interaction_id }] : []),
    ...(!f('budget') && facts.length ? [{ say: 'Ask what budget they have in mind.', source: null }] : []),
  ].slice(0, 4)
  const base = { channel, closes, points, source: qs[0]?.source_interaction_id ?? null }
  const make = (kind: Next['kind'], score: number, title: string, why: string, by: Next['by'], draft = '', over: Partial<Next> = {}): Next => ({ ...base, kind, score: Math.round(score * 10) / 10, title, why, by, draft, ...over })
  const answerLine = [said, checking && `${checking} I will reply as soon as it is confirmed.`].filter(Boolean).join(' ')
  const wait = s.waiting_since ? hrs(s.waiting_since) : qs.length ? Math.max(...qs.map((l) => hrs(l.opened_at))) : 0

  const quiet = Math.min(since(s.last_inbound_at), since(s.last_outbound_at)), stay = hrs(s.stage_since) / 24
  const checkIn = (score: number, title: string, why: string, over: Partial<Next> = {}) => {
    const help = concern && answers.find((a) => topicLabel(a.topic) === concern.value && (!a.programme || s.programme.startsWith(a.programme)))
    return make('stalled', score, title, `${why}${concern ? ` Last known worry: ${low(concern.value)}.` : ''}`, 'message',
      `Hello ${who}, are you still considering ${s.programme || 'joining us'}? ${help ? `You had a question about ${ABOUT[help.topic]}. ${help.body} ` : ''}Is there anything I can help you decide?`, { source: concern?.source_interaction_id ?? null, ...over })
  }
  const wants = promises.find((p) => /^Send the approved information/.test(p.text)), facts4 = wants ? answers.filter((a) => !a.programme || s.programme.toLowerCase().startsWith(a.programme.toLowerCase())).slice(0, 4) : []
  if (wants) return make(hrs(wants.due_at) > 0 ? 'late' : 'question', (hrs(wants.due_at) > 0 ? 100 : 62) + Math.min(wait, 20), `Send ${who} the course information`, facts4.length ? `They asked for a brochure. ${facts4.length} approved ${facts4.length === 1 ? 'answer is' : 'answers are'} ready below.` : 'They asked for a brochure, but no information is approved for this programme yet.', 'message', `Hello ${who}, here is the information you asked for about ${s.programme || 'our programmes'}.\n\n${facts4.map((a) => a.body).join('\n\n')}\n\nWhat else would you like to know?`, { closes: [wants.id, ...closes], source: wants.source_interaction_id })
  const asked = promises.find((p) => /^Check in, asked by/.test(p.text))
  if (asked && !qs.length) return checkIn(65, `Check in with ${who}`, `${asked.text.replace('Check in, asked by ', '')} asked for this. They have been at the same step for ${span(stay * 24)}.`, { closes: [asked.id] })
  const late = promises.find((p) => hrs(p.due_at) > 0)
  if (late) {
    const h = hrs(late.due_at), call = isCall(late.text)
    return make('late', 100 + Math.min(h, 72), late.text, `You promised this. It is ${span(h)} late.`, call ? 'call' : 'message',
      call ? `Hello ${who}, I am sorry our call is late. ${best ? `Can we speak ${/^(after|before|around)/.test(best) ? `today ${best}` : `in the ${best}`}?` : 'What time suits you today?'}${answerLine ? ` ${answerLine}` : ''}` : `Hello ${who}, I am sorry for the delay. ${open.length ? [said, checking, 'I will reply by tomorrow at 5 pm.'].filter(Boolean).join(' ') : said || (/visit|date/i.test(late.text) ? 'Which day this week suits you for a campus visit?' : 'I will send this to you today.')}`,
      { closes: [late.id, ...closes], source: late.source_interaction_id ?? base.source })
  }
  if (s.stage === 'new' && !s.last_outbound_at) {
    const h = hrs(s.created_at)
    return make('new', s.cold ? 40 + Math.min(h, 30) / 4 : 60 + Math.min(h, 30), qs.length ? `Answer ${who}’s first question` : `Welcome ${who}`, `New enquiry, waiting ${span(h)} for a first reply.`, 'message',
      `Hello ${who}, thank you for asking about ${s.programme || 'our programmes'}. ${answerLine || 'What would you like to know first?'}`)
  }
  if (qs.length && !s.cold) {
    if (ready.length) return make('question', 50 + Math.min(wait, 40), `Answer ${who} about ${list(ready.map((r) => ABOUT[r.t]))}`, `Asked ${span(wait)} ago. The approved answer is ready.`, 'message', `Hello ${who}, ${low(answerLine)}`.replace(/, ([a-z])(?=[A-Z])/, (_, c) => `, ${c.toUpperCase()}`))
    const told = qs.every((l) => s.last_outbound_at && +new Date(s.last_outbound_at) > +new Date(l.opened_at))
    if (!told) return make('holding', 48 + Math.min(wait, 40), `Tell ${who} you are checking`, `Asked ${span(wait)} ago. There is no approved answer yet, so your manager has been told.`, 'message', `Hello ${who}, thank you for your question. ${checking} I will reply as soon as it is confirmed.`, { closes: [] })
    if (!promises.length) return make('waiting', 12, 'Waiting for your manager’s answer', `${who} knows you are checking. The reply appears here when the answer is approved.`, 'none')
  }
  const missing = s.stage === 'applied' && on('documents') ? docsFor(s.programme).filter((d) => !docs.includes(d)) : []
  if (missing.length && since(s.last_outbound_at) > 72) return make('documents', 36 + Math.min(stay, 10) / 10, `Ask ${who} for ${missing.length === 1 ? `the ${low(missing[0])}` : `${missing.length} documents`}`, `Applied ${span(stay * 24)} ago. Still missing: ${low(list(missing))}.`, 'message', `Hello ${who}, your application is with us. To complete it, please upload your ${low(list(missing))}. Tell me if any of these is a problem.`)
  if (promises.length) { const h = -hrs(promises[0].due_at); return make('planned', 20 - Math.min(h, 480) / 48, promises[0].text, `Planned for ${span(h)} from now. Nothing to do yet.`, 'none', '', { source: promises[0].source_interaction_id }) }
  if (s.stage === 'offered' && quiet > 48) return make('offer', 37, `Ask ${who} about the offer`, `The offer has been open for ${span(stay * 24)} with no decision.`, 'call', `Hello ${who}, have you had time to think about your offer? I can answer any question that is left, or speak with your family.`)
  if (stall[s.stage] && stay > stall[s.stage] && quiet > 72 && on('stalled')) return checkIn(30 + Math.min(stay, 30) / 10, `Check in with ${who}`, `At the same step for ${span(stay * 24)} and quiet for ${span(quiet)}.`)
  return make('quiet', 0, 'Nothing is owed', quiet > 1e5 ? 'No conversations yet.' : `Last contact was ${span(quiet)} ago.`, 'none')
}

/** A few hours from now, but never at night: after 7 pm or before 9 am it becomes 10 am. India time. */
export function soon(hours: number, now = new Date()) {
  const ist = new Date(now.getTime() + (hours + 5.5) * H), h = ist.getUTCHours(); if (h >= 19 || h < 9) { if (h >= 19) ist.setUTCDate(ist.getUTCDate() + 1); ist.setUTCHours(10, 0, 0, 0) }
  return new Date(ist.getTime() - 5.5 * H).toISOString()
}
/** When to try again after nobody answered: the student's own best time if known, otherwise later today or tomorrow morning. India time. */
export function retryAt(best: string | undefined, now = new Date()) {
  const ist = new Date(now.getTime() + 330 * 60_000), h = ist.getUTCHours()
  const m = best?.match(/(after|before|around)\s+(\d{1,2})(?::(\d{2}))?\s?(am|pm)?/i)
  let hour = m ? Number(m[2]) + ((m[4]?.toLowerCase() === 'pm' || (!m[4] && Number(m[2]) < 9)) && Number(m[2]) < 12 ? 12 : 0) - (m[1].toLowerCase() === 'before' ? 1 : 0) : /morning/i.test(best ?? '') ? 10 : /afternoon/i.test(best ?? '') ? 14 : /evening/i.test(best ?? '') ? 18 : h < 16 ? h + 3 : 11
  hour = Math.min(Math.max(hour, 9), 20)
  const at = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), hour, m?.[3] ? Number(m[3]) : 0) - 330 * 60_000)
  if (at.getTime() < now.getTime() + H) at.setTime(at.getTime() + 24 * H)
  return at.toISOString()
}
