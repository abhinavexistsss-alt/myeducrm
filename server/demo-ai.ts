/**
 * The demo AI of a practice office. No model runs here. Each answer is put together by fixed code from the same record lines a model would get,
 * and every answer says so on the page. A real institution never reaches this file: aiState offers it to practice offices only.
 */
import { rules, type Item } from './ai.js'
import type { Job } from './copilot.js'
import { topicOf } from './insight.js'
import { MODELS } from './models.js'

export const DEMO = 'Practice mode', DEMO_NAME = 'Demo AI'
const cut = (t: string, n = 230) => (t.length > n ? `${t.slice(0, n - 1).replace(/\s\S*$/, '')}…` : t), dot = (t: string) => (/[.!?…”]$/.test(t.trim()) ? t.trim() : `${t.trim()}.`)
const SKIP = /^(which|where|there|their|about|would|could|should|student|what|when|have|does|with|that|this|from|they|them|your)$/
const near = (q: string, items: Item[]) => { const words = (q.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []).filter((w) => !SKIP.test(w)), topic = topicOf(q); return items.map((i) => ({ i, n: words.filter((w) => i.text.toLowerCase().includes(w.slice(0, 6))).length + (topic !== 'other' && topicOf(i.text) === topic ? 2 : 0) })).filter((x) => x.n).sort((a, b) => b.n - a.n).map((x) => x.i) }
const info = /^Approved information, ([^:]+): ([\s\S]*)$/, shown = (xs: Item[]) => xs.slice(0, 5).map((i) => ({ text: cut(i.text, 240), source: i.id }))
const people = (items: Item[]) => items.flatMap((i) => { const m = i.text.match(/^Counsellor (.+): (\d+) of (\d+) students, (\d+) late follow-ups, (\d+) unanswered questions/); return m ? [{ i, name: m[1], load: +m[2], room: +m[3] - +m[2], late: +m[4], open: +m[5] }] : [] })
const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

export function demoAnswer(j: Job, ms: number) {
  const base = { engine: 'demo' as const, model: DEMO_NAME, ms }, say = (text: string, points: string[], used: Item[]) => ({ ...base, found: true, text, points, dropped: 0, list: shown(used) })
  if (j.task === 'note') return { ...rules(j.text), ...base }
  if (j.task === 'ask') {
    const hits = near(j.text, j.items)
    if (j.about === 'team') { const t = people(j.items).sort((a, b) => b.late - a.late)[0]; return say(hits.length ? `These team figures fit your question. ${dot(cut(hits[0].text))}` : `No figure answers that directly. ${j.items[0]?.text ?? ''}${t ? ` ${t.name} has the most late follow-ups: ${t.late}.` : ''}`, [], hits.length ? hits : j.items.slice(0, 3)) }
    const ok = hits.find((i) => info.test(i.text)), m = ok?.text.match(info); if (m) return { ...say(dot(m[2]), [], [ok!]), basis: 'approved' }
    if (hits.length) return { ...say(`The record mentions this. ${dot(cut(hits[0].text))}`, [], hits), basis: 'conversation' }
    const topics = j.items.flatMap((i) => i.text.match(info)?.[1] ?? []).slice(0, 4); return { ...base, found: false, text: `Nothing on record answers that yet.${topics.length ? ` You can ask about: ${topics.join(', ')}.` : ''}`, points: [], list: [] }
  }
  const { items, kind } = j, head = items[0]?.text ?? ''
  if (kind === 'day') { const rows = items.slice(1), name = rows[0]?.text.split(',')[0]; return say(rows.length ? `${head} Start with ${name}, then work down this list.` : 'Nobody needs anything from you right now.', rows.slice(0, 4).map((r) => { const [who, ...rest] = r.text.split(': '); return cut(`${who.split(',')[0]}: ${rest.join(': ')}`) }), rows) }
  if (kind === 'order') {
    const t = people(items).sort((a, b) => b.late - a.late || b.open - a.open), stuck = items.flatMap((i) => { const m = i.text.match(/^Step (.+): (\d+) students, .* (\d+) for more than ten days/); return m && !/Enrolled|Not joining/.test(m[1]) && +m[3] ? [{ i, name: m[1], n: +m[3] }] : [] }).sort((a, b) => b.n - a.n)[0], gap = items.flatMap((i) => { const m = i.text.match(/^Question topic (.+): (\d+) students waiting, (\d+) without/); return m && +m[3] ? [{ i, name: m[1], n: +m[3] }] : [] }).sort((a, b) => b.n - a.n)[0], free = [...t].sort((a, b) => b.room - a.room)[0]
    const points = [...t.filter((x) => x.late).slice(0, 2).map((x) => `Help ${x.name} first: ${many(x.late, 'late follow-up')} and ${many(x.open, 'unanswered question')}.`), ...(gap ? [`Approve an answer about ${gap.name.toLowerCase()}. ${many(gap.n, 'student')} cannot get one yet.`] : []), ...(stuck ? [`Look at the step ${stuck.name}: ${many(stuck.n, 'student')} there for more than ten days.`] : [])]
    return say(`${t[0]?.late ? `${t[0].name} needs help most.` : 'No counsellor has late work.'}${free ? ` ${free.name} has the most room for new students: ${free.room}.` : ''}`, points, [...t.slice(0, 3).map((x) => x.i), ...(gap ? [gap.i] : []), ...(stuck ? [stuck.i] : [])])
  }
  const m = head.match(/^Student: (.+?)\. Programme: (.+?)\. City: (.+?)\. Step: (.+?) since/), who = m?.[1] ?? 'the student', prog = m && m[2] !== 'not chosen' ? m[2] : 'our programmes'
  const fact = (k: string) => items.find((i) => i.student && i.text.startsWith(`${k}: `)), val = (i?: Item) => i?.text.replace(/^[^:]+: /, '').replace(/ \(a guess, not confirmed\)$/, ''), qs = items.filter((i) => /^Open question/.test(i.text)), promise = items.find((i) => /^(Overdue promise|Promise), due/.test(i.text)), worry = fact('concern'), budget = fact('budget'), approved = items.filter((i) => info.test(i.text))
  const reply = (q: Item) => { const t = topicOf(val(q)!); return t === 'other' ? undefined : approved.find((a) => topicOf(a.text) === t) }
  if (kind === 'brief') { const used = [items[0], ...qs.slice(0, 2), promise, worry, budget].filter((x): x is Item => !!x); return say(`${who} is at the step ${m?.[4] ?? 'New'} and is looking at ${prog}.${worry ? ` The main worry is ${val(worry)!.toLowerCase()}.` : ''}${qs.length ? ` ${many(qs.length, 'question')} still ${qs.length === 1 ? 'needs' : 'need'} an answer.` : ''}`, [...(promise ? [cut(`${/^Overdue/.test(promise.text) ? 'Late promise' : 'Our promise'}: ${val(promise)}`)] : []), ...qs.slice(0, 2).map((q) => cut(`Answer this first: ${val(q)}`)), worry ? `Speak about ${val(worry)!.toLowerCase()} before anything else.` : 'Ask what would stop them from joining.', ...(budget ? [] : ['Ask about the budget. It is not known yet.'])].slice(0, 4), used) }
  const q = qs[0], a = q && reply(q)
  return say(`Hello ${who}, thank you for your interest in ${prog}. ${a ? dot(a.text.match(info)![2]) : q ? 'I am checking your question with the office and will write to you as soon as I have the answer.' : 'I am here if you have any question about the course, the fees or the next step.'} When is a good time to speak with you?`, [], [items[0], ...(q ? [q] : []), ...(a ? [a] : [])])
}

/** How far a demo task is. It moves with the clock, so it needs no work in the background and looks the same on every server. */
export function demoStep(task: string, model: string, ms: number) {
  if (task === 'install') { const total = parseFloat(MODELS.find((m) => m.name === model)?.size ?? '3') * 1e9; return { over: ms > 5000, words: 0, total, done: Math.min(total, Math.round((total * ms) / 5000)) } }
  const need = task === 'remove' ? 700 : 2400; return { over: ms > need, words: Math.max(1, Math.round((ms - 500) / 45)), total: 0, done: 0 }
}
