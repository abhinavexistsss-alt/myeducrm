/** What a counsellor needs before speaking: a brief with sources, and answers to questions about one student. Works without any model. */
import { topicLabel, topicOf } from './insight.js'
import type { Item } from './ai.js'
import type { Row } from './db.js'
import { answerFor, docsFor, first, list, span, type Approved, type Fact, type Loop, type Next } from './next.js'

const CH: Record<string, string> = { call: 'call', whatsapp: 'WhatsApp', sms: 'SMS', email: 'email', webchat: 'web chat', video: 'video', walkin: 'walk-in', note: 'note' }
export const STAGE: Record<string, string> = { new: 'New', contacted: 'Contacted', counselling: 'Counselling', applied: 'Applied', offered: 'Offered', enrolled: 'Enrolled', lost: 'Not joining' }
export const day = (d: any) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' }).format(new Date(d))
const hrs = (d: any) => (Date.now() - new Date(d).getTime()) / 3600_000
export interface Record_ { s: Row; timeline: Row[]; loops: Loop[]; facts: Fact[]; answers: Approved[]; docs: string[]; next: Next }
export interface Line { text: string; source: string | null; basis: 'stated' | 'inferred' | 'record' }

export function brief({ s, timeline, loops, facts, docs }: Record_): Line[] {
  const who = first(s.name), f = (k: string) => facts.find((x) => x.field === k), out: Line[] = []
  const add = (text: string, x?: Fact) => out.push({ text, source: x?.source_interaction_id ?? null, basis: (x?.basis as Line['basis']) ?? 'record' })
  add(`${who}${s.city ? ` is from ${s.city} and` : ''} is looking at ${s.programme || 'a programme, not chosen yet'}. ${STAGE[s.stage]} for ${span(hrs(s.stage_since))}.`)
  if (f('background')) add(`Background: ${f('background')!.value}.`, f('background'))
  if (f('budget')) add(`Budget: ${f('budget')!.value}.`, f('budget'))
  if (f('concern')) add(`Main worry: ${facts.filter((x) => x.field === 'concern').map((x) => x.value.toLowerCase()).join(' and ')}.`, f('concern'))
  if (f('family')) add(`${f('family')!.value}.`, f('family'))
  if (f('contact_time')) add(`Best time to call: ${f('contact_time')!.value}.`, f('contact_time'))
  for (const l of loops.filter((x) => x.kind === 'promise').slice(0, 2)) out.push({ text: `${/they asked|^(check in|send again|try again|call again)/i.test(l.text) ? 'Planned' : 'We promised'}: ${l.text}. ${hrs(l.due_at) > 0 ? `${span(hrs(l.due_at))} late.` : `Due ${day(l.due_at)}.`}`, source: l.source_interaction_id, basis: 'record' })
  for (const l of loops.filter((x) => x.kind === 'question').slice(0, 2)) out.push({ text: `Still waiting to hear: “${l.text}”`, source: l.source_interaction_id, basis: 'stated' })
  if (s.stage === 'applied') { const m = docsFor(s.programme).filter((d) => !docs.includes(d)); if (m.length) add(`Missing documents: ${list(m).toLowerCase()}.`) }
  if (!timeline.length) add('No conversations yet.')
  return out
}
/** The only text a model may read about a student: numbered, already free of contacts, and only what this person may open. */
export function items({ s, timeline, loops, facts, answers, docs }: Record_): Item[] {
  const rows: [string | null, string, boolean?][] = [
    [null, `Student: ${first(s.name)}. Programme: ${s.programme || 'not chosen'}. City: ${s.city || 'not known'}. Step: ${STAGE[s.stage]} since ${day(s.stage_since)}.`],
    ...facts.slice(0, 10).map((f): [string | null, string, boolean] => [f.source_interaction_id, `${f.field.replace('_', ' ')}: ${f.value}${f.basis === 'inferred' ? ' (a guess, not confirmed)' : ''}`, true]),
    ...[...timeline].slice(0, 12).reverse().map((i): [string, string, boolean] => [i.id, `${day(i.at)}, ${CH[i.channel]}, ${i.direction === 'in' ? 'student' : i.actor ?? 'college'}: ${String(i.body).slice(0, 400)}`, i.direction === 'in']),
    ...loops.slice(0, 14).map((l): [string | null, string, boolean] => [l.source_interaction_id, l.kind === 'question' ? `Open question since ${day(l.opened_at)}: ${l.text}` : `${hrs(l.due_at) > 0 ? 'Overdue promise' : 'Promise'}, due ${day(l.due_at)}: ${l.text}`, l.kind === 'question']),
    ...(s.stage === 'applied' || s.stage === 'offered' ? [[null, `Documents received: ${docs.join(', ') || 'none'}. Missing: ${docsFor(s.programme).filter((d) => !docs.includes(d)).join(', ') || 'none'}.`] as [null, string]] : []),
    ...answers.filter((a) => !a.programme || s.programme.toLowerCase().startsWith(a.programme.toLowerCase())).slice(0, 8).map((a): [null, string] => [null, `Approved information, ${a.title}: ${a.body}`]),
  ]
  return rows.map(([id, text, student], i) => ({ n: i + 1, id, text, ...(student ? { student } : {}) }))
}

export interface Reply { found: boolean; text: string; list: { text: string; source: string | null }[] }
export const ASKS = ['What did they ask last time?', 'Why have they not moved forward?', 'What worries them?', 'What should we talk about next?', 'What have we promised?', 'What can I tell them about the programme?']
/** Answers the everyday questions exactly, from the record. Returns null when a model should try. */
export function answer(q: string, r: Record_): Reply | null {
  const { s, timeline, loops, facts, answers, docs, next } = r, who = first(s.name), t = q.toLowerCase()
  const yes = (text: string, xs: Reply['list'] = []): Reply => ({ found: true, text, list: xs }), no = (text: string): Reply => ({ found: false, text, list: [] })
  if (/\b(phone|mobile|number|e-?mail address|contact details?|whatsapp number)\b/.test(t) && !/\b(call|speak|best time)\b/.test(t)) return no('Contact details are never shown to anyone. Use Call or Send, and EduCRM connects you.')
  const promises = loops.filter((l) => l.kind === 'promise'), qs = loops.filter((l) => l.kind === 'question'), late = promises.filter((p) => hrs(p.due_at) > 0)
  if (/\b(overdue|late|missed)\b/.test(t)) return late.length ? yes(`${late.length} ${late.length === 1 ? 'follow-up is' : 'follow-ups are'} late.`, late.map((l) => ({ text: `${l.text}. Due ${day(l.due_at)}, ${span(hrs(l.due_at))} late.`, source: l.source_interaction_id }))) : yes('Nothing is late for this student.')
  if (/\b(commit\w*|promis\w*|owe|agreed)\b/.test(t)) return promises.length ? yes(`We have ${promises.length} open ${promises.length === 1 ? 'promise' : 'promises'}.`, promises.map((l) => ({ text: `${l.text}. ${hrs(l.due_at) > 0 ? `${span(hrs(l.due_at))} late.` : `Due ${day(l.due_at)}.`}`, source: l.source_interaction_id }))) : yes('We have no open promise to this student.')
  if (/\b(why|stuck|stall\w*|progress\w*|blocking|holding|moved? forward)\b/.test(t)) {
    const c = facts.filter((f) => f.field === 'concern'), fam = facts.find((f) => f.field === 'family'), miss = s.stage === 'applied' ? docsFor(s.programme).filter((d) => !docs.includes(d)) : []
    const xs = [...late.map((l) => ({ text: `Our promise is late: ${l.text}.`, source: l.source_interaction_id })), ...qs.map((l) => ({ text: `Unanswered for ${span(hrs(l.opened_at))}: “${l.text}”`, source: l.source_interaction_id })), ...c.map((x) => ({ text: `Worried about ${x.value.toLowerCase()}. “${x.quote}”`, source: x.source_interaction_id })), ...(fam ? [{ text: `${fam.value}.`, source: fam.source_interaction_id }] : []), ...(miss.length ? [{ text: `Missing documents: ${list(miss).toLowerCase()}.`, source: null }] : [])].slice(0, 5)
    return yes(xs.length ? `${who} has been at ${STAGE[s.stage]} for ${span(hrs(s.stage_since))}. The record shows ${xs.length === 1 ? 'one reason' : `${xs.length} likely reasons`}.` : `${who} has been at ${STAGE[s.stage]} for ${span(hrs(s.stage_since))}. The record shows no reason. Ask what is still open.`, xs)
  }
  if (/\b(worr\w*|concern\w*|objection\w*|afraid|doubt\w*|hesitat\w*)\b/.test(t)) { const c = facts.filter((f) => f.field === 'concern'); return c.length ? yes(`${who} seems worried about ${list(c.map((x) => x.value.toLowerCase()))}. This is a reading of their words, so check it.`, c.map((x) => ({ text: `“${x.quote}”`, source: x.source_interaction_id }))) : yes('No worry is recorded yet. Ask what would stop them from joining.') }
  if (/\b(next|discuss|talk about|say|prepare|suggest)\b/.test(t)) return yes(next.title === 'Nothing is owed' ? `Nothing is owed to ${who}.` : `Next step: ${next.title}. ${next.why}`, next.points.map((p) => ({ text: p.say, source: p.source })))
  if (/\b(last|latest|previous|recent)\b/.test(t)) {
    const talk = timeline.filter((i) => i.channel !== 'note' || i.direction === 'internal'), at = talk[0] && +new Date(talk[0].at), same = talk.filter((i) => at - +new Date(i.at) < 12 * 3600_000).slice(0, 4), asked = same.filter((i) => i.direction === 'in' || /ask/i.test(i.body))
    return talk.length ? yes(`The last conversation was on ${day(talk[0].at)} by ${CH[talk[0].channel]}.`, (asked.length ? asked : same).reverse().map((i) => ({ text: `${i.direction === 'in' ? who : i.actor ?? 'College'}: ${String(i.body).slice(0, 260)}`, source: i.id }))) : yes('There are no conversations yet.')
  }
  // Details already known about the student come before the college's general information.
  const own = ([['budget', /\b(budget|afford)\b/], ['family', /\b(family|father|mother|parents?)\b.*\b(agree|decide|involved|think|want)/], ['contact_time', /\b(best|good|right) time\b|\bwhen (?:can|should) (?:i|we) call\b/], ['background', /\b(background|qualification|studied)\b/]] as [string, RegExp][]).find(([, re]) => re.test(t))?.[0]
  if (own) { const xs = facts.filter((f) => f.field === own); if (xs.length || own === 'budget') return xs.length ? yes(`${list(xs.map((x) => x.value))}.`, xs.map((x) => ({ text: x.quote ? `“${x.quote}”` : `${x.value}, added by a counsellor`, source: x.source_interaction_id }))) : no(`${who}’s budget is not known yet. Ask on the next call.`) }
  // A question may name another programme than the student's own.
  const named = q.match(/\b(MBA|BBA|BCom|BTech|BCA)\b/i)?.[1], prog = named && !s.programme.toLowerCase().startsWith(named.toLowerCase()) ? named.toUpperCase().replace('BCOM', 'BCom').replace('BTECH', 'BTech') : s.programme
  const topic = topicOf(t), a = topic !== 'other' && answerFor(answers, topic, prog)
  if (topic !== 'other') { const said = timeline.filter((i) => i.direction === 'in' && topicOf(String(i.body)) === topic).slice(0, 2); return a ? yes(prog === s.programme || a.programme ? a.body : `${a.body} This holds for every programme.`, [{ text: `Approved answer: ${a.title}`, source: null }, ...said.map((i) => ({ text: `${who} said on ${day(i.at)}: “${String(i.body).slice(0, 200)}”`, source: i.id }))]) : { found: false, text: `There is no approved answer about ${topicLabel(topic).toLowerCase()} for ${prog || 'this programme'}. Your manager can add one.`, list: said.map((i) => ({ text: `${who}: “${String(i.body).slice(0, 200)}”`, source: i.id })) } }
  if (/\b(programme|program|course|share|information|tell)\b/.test(t)) { const xs = answers.filter((x) => !x.programme || s.programme.toLowerCase().startsWith(x.programme.toLowerCase())).slice(0, 5); return xs.length ? yes(`These facts about ${s.programme || 'our programmes'} are approved to share.`, xs.map((x) => ({ text: `${x.title}: ${x.body}`, source: null }))) : no('No approved information exists for this programme yet.') }
  return null
}
/** Without a model, a free question becomes a search of the record, and says so. */
export function search(q: string, r: Record_): Reply {
  const stop = new Set('what when where which who how does did the and for this that with has have are was were about they them their our you your student any can will'.split(' '))
  const words = q.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu)?.filter((w) => !stop.has(w)) ?? []
  const hits = r.timeline.map((i) => ({ i, n: words.filter((w) => String(i.body).toLowerCase().includes(w.slice(0, 6))).length })).filter((x) => x.n).sort((a, b) => b.n - a.n).slice(0, 3)
  return hits.length ? { found: true, text: 'These parts of the record mention it.', list: hits.map(({ i }) => ({ text: `${day(i.at)}: ${String(i.body).slice(0, 240)}`, source: i.id })) } : { found: false, text: 'The record does not mention this.', list: [] }
}

/** An invented call for the demo, built from the student's own record so that it fits. Always labelled as invented. */
export function inventedCall({ s, loops, facts, answers }: Record_): string {
  const who = first(s.name), q = loops.find((l) => l.kind === 'question'), a = q && answerFor(answers, q.topic, s.programme), fam = facts.some((f) => f.field === 'family')
  const lines = [`Counsellor: Hello, this is the admissions office. Am I speaking with ${who}?`, 'Student: Yes, hello.']
  if (q) lines.push(`Student: ${q.text}`, `Counsellor: ${a ? a.body : 'I will check this with the office and call you tomorrow at 5.'}`)
  if (!facts.some((f) => f.field === 'budget')) lines.push('Counsellor: What budget do you have in mind?', `Student: Around ${/^mba/i.test(s.programme) ? '10' : '6'} lakh in total.`)
  lines.push(fam ? 'Student: My father thinks the fee is too high. He wants to speak with you as well.' : 'Student: I need to discuss it with my mother. She is worried about the hostel.')
  if (s.stage === 'counselling' || s.stage === 'contacted') lines.push('Counsellor: Have you started the application?', 'Student: Not yet. I am also comparing it with another college.')
  lines.push(q && !a ? 'Student: Thank you. Please call after 6 pm.' : 'Counsellor: I will call you on Tuesday after 6 to finish this.', 'Student: Okay, thank you.')
  return lines.join('\n')
}

// ---------- Questions about the team ----------
export interface Team { stages: Row[]; team: Row[]; topics: Row[]; concerns: Row[]; lost: Row[]; sources: Row[]; programmes: Row[]; totals: Row }
export const TEAM_ASKS = ['Who needs help first?', 'Where do students get stuck?', 'What worries students most?', 'Which programme is most in demand?', 'Who has room for more students?']
export function teamItems(o: Team): Item[] {
  const rows = [
    `Active students: ${o.totals.active}. Without a counsellor: ${o.totals.unassigned}. Help requested: ${o.totals.escalated}.`,
    ...o.stages.map((s) => `Step ${STAGE[s.stage]}: ${s.n} students, ${s.days} days on average, ${s.stalled} for more than ten days.`),
    ...o.team.map((t) => `Counsellor ${t.name}: ${t.load} of ${t.capacity} students, ${t.late} late follow-ups, ${t.questions} unanswered questions, ${t.untouched} new without a reply, ${t.accepting ? 'receiving' : 'paused'}.`),
    ...o.topics.map((t) => `Question topic ${t.label}: ${t.students} students waiting, ${t.unanswerable} without an approved answer.`),
    ...o.concerns.map((c) => `Worry ${c.value}: ${c.n} students.`), ...o.lost.map((l) => `Reason for leaving "${l.reason}": ${l.n} students.`),
    ...o.programmes.map((p) => `Programme ${p.programme || 'not chosen'}: ${p.n} enquiries, ${p.applied} applied.`), ...o.sources.map((s) => `Source ${s.source}: ${s.n} enquiries, ${s.applied} applied.`),
  ]
  return rows.map((text, i) => ({ n: i + 1, id: null, text }))
}
export function teamAnswer(q: string, o: Team): Reply | null {
  const t = q.toLowerCase(), yes = (text: string, xs: string[] = []): Reply => ({ found: true, text, list: xs.map((text) => ({ text, source: null })) })
  if (/\b(phone|mobile|numbers? of|contact details?|e-?mail|export|download)\b/.test(t)) return { found: false, text: 'This answers from team figures only. Contact details and lists are never given out.', list: [] }
  const late = [...o.team].filter((x) => x.late).sort((a, b) => b.late - a.late)
  if (/\b(late|help|first|behind|missed|overdue|attention)\b/.test(t)) return late.length ? yes(`${late[0].name} needs help first, with ${late[0].late} late ${late[0].late === 1 ? 'follow-up' : 'follow-ups'}.`, late.map((x) => `${x.name}: ${x.late} late, ${x.questions} unanswered, ${x.load} of ${x.capacity} students`)) : yes('Nobody has a late follow-up.')
  if (/\b(room|capacity|free|workload|overload\w*|busy|distribut\w*)\b/.test(t)) { const r = [...o.team].filter((x) => x.accepting).sort((a, b) => b.capacity - b.load - (a.capacity - a.load)); return r.length ? yes(`${r[0].name} has the most room: ${r[0].capacity - r[0].load} more students.`, r.map((x) => `${x.name}: ${x.load} of ${x.capacity}`)) : yes('Every counsellor is paused.') }
  if (/\b(stuck|stall\w*|bottleneck|slow\w*|drop|stop|ageing|aging)\b/.test(t)) { const s = o.stages.filter((x) => !['enrolled', 'lost'].includes(x.stage) && x.stalled).sort((a, b) => b.stalled - a.stalled); return s.length ? yes(`Most students get stuck at ${STAGE[s[0].stage]}: ${s[0].stalled} have been there for more than ten days.`, s.map((x) => `${STAGE[x.stage]}: ${x.stalled} of ${x.n} stuck, ${x.days} days on average`)) : yes('No step has students waiting for more than ten days.') }
  if (/\b(worr\w*|concern\w*|objection\w*)\b/.test(t)) return o.concerns.length ? yes(`${o.concerns[0].value} worries students most.`, o.concerns.map((c) => `${c.value}: ${c.n} students`)) : yes('No worries are recorded yet.')
  if (/\b(programme|program|course|demand|popular)\b/.test(t)) return o.programmes.length ? yes(`${o.programmes[0].programme} has the most enquiries: ${o.programmes[0].n}.`, o.programmes.slice(0, 6).map((p) => `${p.programme}: ${p.n} ${p.n === 1 ? 'enquiry' : 'enquiries'}, ${p.applied} applied`)) : null
  if (/\b(ask\w*|question\w*|unanswered)\b/.test(t)) return o.topics.length ? yes(`Students ask most about ${o.topics[0].label.toLowerCase()}.`, o.topics.map((x) => `${x.label}: ${x.students} waiting${x.unanswerable ? `, ${x.unanswerable} without an approved answer` : ''}`)) : yes('No question is waiting.')
  if (/\b(source|channel|come from)\b/.test(t)) return yes(`Most students come through ${o.sources[0]?.source ?? 'no source yet'}.`, o.sources.map((x) => `${x.source}: ${x.n} ${x.n === 1 ? 'enquiry' : 'enquiries'}, ${x.applied} applied`))
  if (/\b(leav\w*|lost|lose|why not)\b/.test(t)) return o.lost.length ? yes(`The most common reason for leaving is “${o.lost[0].reason}”.`, o.lost.map((x) => `${x.reason}: ${x.n}`)) : yes('Nobody has left yet.')
  return null
}
