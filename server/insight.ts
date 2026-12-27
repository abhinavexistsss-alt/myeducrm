/** Deterministic reading of messages and notes. Free, instant, and every result carries the words it came from. */
export const TOPICS: Record<string, { label: string; words: RegExp }> = {
  instalments: { label: 'Fee instalments', words: /\b(instal?lments?|emi|part payment|pay in parts|education loan|loan|kisht)\b/i },
  scholarship: { label: 'Scholarships', words: /\b(scholarships?|waiver|concession|discount|financial aid)\b/i },
  placements: { label: 'Placements', words: /\b(placements?|package|recruit\w*|companies|internships?|jobs?|average salary|roi)\b/i },
  hostel: { label: 'Hostel', words: /\b(hostel|accommodation|mess|room|pg|stay on campus|safety|safe)\b/i },
  eligibility: { label: 'Eligibility', words: /\b(eligib\w*|cut-?off|percentage|minimum marks|cat score|cuet|jee|mat|xat|backlogs?|gap year)\b/i },
  deadline: { label: 'Dates and deadlines', words: /\b(deadline|last date|closing date|when (does|do|will|is)|session start|kab)\b/i },
  documents: { label: 'Documents', words: /\b(documents?|marksheets?|certificates?|transfer certificate|migration|upload)\b/i },
  visit: { label: 'Campus visit', words: /\b(campus (visit|tour)|visit (the )?campus|open day|come and see)\b/i },
  curriculum: { label: 'Course content', words: /\b(curriculum|syllabus|subjects?|speciali[sz]ations?|electives?|faculty|course content)\b/i },
  fees: { label: 'Fees', words: /\b(fees?|cost|expensive|afford\w*|tuition|price|kitni|budget)\b/i },
}
export const topicOf = (t: string) => Object.keys(TOPICS).find((k) => TOPICS[k].words.test(t)) ?? 'other'
export const topicLabel = (t: string) => TOPICS[t]?.label ?? 'Other questions'

/** Speech often arrives as one long sentence with commas. Splitting it keeps each quote to the words that matter. */
export const sentences = (t: string) => t.match(/[^.!?\n]+[.!?]*/g)?.flatMap((s) => (s.length > 130 ? s.split(/,\s+/) : [s])).map((s) => s.trim()).filter((s) => s.length > 2) ?? []
const ASKS = /^(what|when|where|which|who|how|is|are|can|could|do|does|will|would|may|kya|kab|kitni|kaise)\b/i
const NOTED = /\b(?:asked|asking|asks|wants to know|wanted to know|enquired|query|unsure)\s+(?:if|whether|about|for|how|when|what)?\s*([^.;\n]{4,120})/i
export function questionsIn(text: string, note = false) {
  return sentences(text).flatMap((s) => {
    if (s.endsWith('?') || (!note && ASKS.test(s) && s.split(' ').length > 3)) return [{ text: s, topic: topicOf(s) }]
    if (note && NOTED.test(s)) { const m = s.match(NOTED)!; return [{ text: m[0].trim(), topic: topicOf(m[0]) }] }
    return []
  }).slice(0, 5)
}

export interface Fact { field: string; value: string; basis: 'stated' | 'inferred'; quote: string }
export const FIELDS: Record<string, string> = { programme: 'Programme', budget: 'Budget', location: 'Location', family: 'Family', concern: 'Concern', contact_time: 'Best time', contact_channel: 'Prefers', background: 'Background' }
const PROGRAMMES: [RegExp, string][] = [
  [/\bmba\b[^.]{0,20}\bfinance\b/i, 'MBA Finance'], [/\bmba\b[^.]{0,20}\bmarketing\b/i, 'MBA Marketing'], [/\bmba\b[^.]{0,24}\banalytics\b/i, 'MBA Business Analytics'], [/\bmba\b/i, 'MBA'],
  [/\bb\.?\s?tech\b[^.]{0,24}\b(ai|artificial)\b/i, 'BTech AI'], [/\bb\.?\s?tech\b/i, 'BTech CSE'], [/\bbba\b/i, 'BBA'], [/\bbca\b/i, 'BCA'], [/\bb\.?\s?com\b/i, 'BCom'],
]
export function factsIn(text: string): Fact[] {
  const out: Fact[] = []
  const add = (field: string, value: string, basis: Fact['basis'], quote: string) => { if (!out.some((f) => f.field === field && f.value === value)) out.push({ field, value, basis, quote: quote.trim().slice(0, 200) }) }
  for (const s of sentences(text)) {
    const p = PROGRAMMES.find(([r]) => r.test(s)); if (p) add('programme', p[1], 'stated', s)
    const b = s.match(/\b(?:budget|afford|up ?to|under|within|maximum|max|at most|spend)\b[^.\d₹]{0,24}(₹?\s?\d+(?:\.\d+)?\s?(?:lakhs?|l|lpa|k)\b)/i) ?? s.match(/(₹?\s?\d+(?:\.\d+)?\s?(?:lakhs?|l|k))\s(?:max|maximum|at most|only)\b/i); if (b) add('budget', b[1].replace(/\s+/g, ' ').trim(), 'stated', s)
    const par = s.match(/\b(father|mother|parents?|papa|mummy|brother|sister|guardian)\b/i)
    if (par && !out.some((f) => f.field === 'family') && /\b(ask|discuss|decid|talk|consult|approve|convince|worried|speak|join|wants?|says?|spoke|scared|decides|thinks)/i.test(s)) add('family', `${par[1][0].toUpperCase()}${par[1].slice(1).toLowerCase()} involved in the decision`, 'inferred', s)
    if (/\b(worried|concern\w*|too (high|expensive|much|far)|costly|expensive|not sure|doubt|afraid|safety|safe|confus\w*|hesitant|scared|comparing)\b/i.test(s)) add('concern', topicOf(s) !== 'other' ? topicLabel(topicOf(s)) : /\b(comparing|other college|another college)\b/i.test(s) ? 'Comparing colleges' : 'Undecided', 'inferred', s)
    const tm = s.match(/\b(?:call|contact|reach|available|free|message)\b[^.]{0,30}?\b((?:after|before|around)\s+\d{1,2}(?::\d{2})?\s?(?:am|pm)?|(?:in the\s+)?(?:morning|evening|afternoon)s?)\b/i); if (tm) add('contact_time', tm[1].replace(/^in the /i, ''), 'stated', s)
    const ch = s.match(/\b(?:prefers?|better on|message me on|text me on|reach me on)\s+(whatsapp|email|sms|calls?|phone)\b/i); if (ch) add('contact_channel', ch[1][0].toUpperCase() + ch[1].slice(1).toLowerCase(), 'stated', s)
    const loc = s.match(/\b(?:from|lives? in|based in|prefers?|near|is in|are in)\s+(Patna|Lucknow|Delhi|Jaipur|Ranchi|Kanpur|Bhopal|Indore|Pune|Mumbai|Kolkata|Gurgaon|Noida|Varanasi|Bengaluru|Hyderabad|Chandigarh|Dehradun)\b/i); if (loc && !/\bcollege\b/i.test(s)) add('location', loc[1], 'stated', s)
    const sc = s.match(/\b((?:scored |got |have )?\d{2}(?:\.\d+)?\s?(?:%|percent|percentile)[^.,;]{0,30})/i); if (sc) add('background', sc[1].trim(), 'stated', s)
  }
  return out.slice(0, 10)
}

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
/** Reads "call back Tuesday after 5" as an Indian-time due date. */
const plain = (t: string) => t.replace(/\b(tmrw|tmrrw|tmr|2mrw|tommorow|tomorow|tommorrow|kal)\b/gi, 'tomorrow').replace(/\b(\d{1,2})\s?(?:baje|bje)\b/gi, 'at $1')
/** `guess` means that no time was written, so 11 am is only a suggestion. */
export function promiseIn(text: string, now = new Date()): { text: string; due: string; quote: string; guess?: boolean } | null {
  const s = sentences(text).flatMap((x) => x.split(/,\s*/)).find((x) => /\b(call ?back|call (him|her|them|again)|follow ?up|send|share|will (call|send|share|check)|remind|get back)\b/i.test(x) || (/^(?:please |pls |to )?(?:call|ring|phone|meet)\b(?! (?:not|missed|dropped|cut|was|went))/i.test(x) && WHEN.test(plain(x))))
  if (!s) return null
  const said = s, w = plain(s)
  const ist = new Date(now.getTime() + 330 * 60_000)
  const day = DAYS.findIndex((d) => new RegExp(`\\b${d.slice(0, 3)}(${d.slice(3)}|s|rs|nes)?\\b`, 'i').test(w))
  let add = /\btoday|tonight\b/i.test(w) ? 0 : 1
  if (/\bday after tomorrow\b/i.test(w)) add = 2
  else if (/\bnext week\b/i.test(w)) add = 7
  else if (day >= 0) add = ((day - ist.getUTCDay() + 7) % 7) || 7
  let h = w.match(/\b(?:at|after|by|around|before)\s+(\d{1,2})(?::(\d{2}))?\s?(am|pm)?\b/i) ?? w.match(/(?:day|tomorrow|today|tonight|mon|tues?|wed|thur?s?|fri|sat|sun)\s+(\d{1,2})(?::(\d{2}))?\s?(am|pm)?(?!\s?(?:lakh|%|percent|dec|jan|feb))\b/i) ?? w.match(/\b(\d{1,2})(?::(\d{2}))?\s?(am|pm)\b/i)
  let hour = h ? Number(h[1]) : 11
  if (h && (h[3]?.toLowerCase() === 'pm' || (!h[3] && hour < 9)) && hour < 12) hour += 12
  const span = w.match(/\b(?:in|after|within)\s+(?:a |an )?(\d{1,3}|one|two|three|four|five|six|seven|ten|half an)?\s*(min(?:ute)?s?|hours?|hrs?|days?|weeks?|months?)\b/i), N: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, ten: 10, 'half an': 0.5 }
  if (span) {
    const n = N[(span[1] ?? 'one').toLowerCase()] ?? Number(span[1]), u = span[2].toLowerCase(), short = /^(min|h)/.test(u), rest = w.replace(span[0], ' '), at = rest.match(/\b(?:at|by|around)\s+(\d{1,2})(?::(\d{2}))?\s?(am|pm)?\b/i)
    if (short) return { text: said[0].toUpperCase() + said.slice(1), due: new Date(now.getTime() + n * (u.startsWith('min') ? 60_000 : 3600_000)).toISOString(), quote: said }
    add = u.startsWith('month') ? 30 * n : u.startsWith('week') ? 7 * n : n; h = at; hour = at ? Number(at[1]) : 11; if (at && (at[3]?.toLowerCase() === 'pm' || (!at[3] && hour < 9)) && hour < 12) hour += 12
  }
  const date = w.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)(?:uary|ruary|ch|il|e|y|ust|t|tember|ober|ember)?\b/i) ?? (() => { const m = w.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)(?:uary|ruary|ch|il|e|y|ust|t|tember|ober|ember)?\s+(\d{1,2})(?:st|nd|rd|th)?\b/i); return m && [m[0], m[2], m[1]] })()
  if (date) {
    const month = 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(date[2].toLowerCase()) / 3, today = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()), on = (y: number) => Date.UTC(y, month, Number(date[1])); let d = on(ist.getUTCFullYear()); if (d < today) d = on(ist.getUTCFullYear() + 1)
    add = Math.round((d - today) / 864e5)
  }
  const due = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + Math.round(add), Math.min(hour, 23), h?.[2] ? Number(h[2]) : 0) - 330 * 60_000)
  if (due <= now) due.setTime(now.getTime() + 2 * 3600_000)
  return { text: said[0].toUpperCase() + said.slice(1), due: due.toISOString(), quote: said, ...(h ? {} : { guess: true }) }
}

/** Something a member of staff wrote that they will do. Stricter than a note: it needs "I will" and a time. */
export function commitmentIn(text: string, now = new Date()) {
  const s = sentences(text).find((x) => /\b(i|we)(?:'|’| wi)ll\b[^.]{0,60}\b(call|send|share|check|confirm|get back|write|reply|speak|arrange|find out)\b/i.test(x) && WHEN.test(x))
  if (!s) return null
  const p = promiseIn(`call back ${s}`, now)!
  const act = s.replace(/^.*?\b(?:i|we)(?:'|’| wi)ll\s+/i, '').replace(/[.!]+$/, '')
  return { text: (act[0].toUpperCase() + act.slice(1)).replace(/\byou\b/g, 'them').replace(/\byour\b/g, 'their'), due: p.due, quote: s, ...(p.guess ? { guess: true } : {}) }
}
const WHEN = /\b(today|tonight|tomorrow|day after|next week|mon|tues?|wed(?:nes)?|thur?s?|fri|sat(?:ur)?|sun)(?:day)?\b|\b(?:at|by|after|before|around)\s+\d/i
/** "Please call me after 6 pm" asks for a call. */
export function callbackIn(text: string, now = new Date()) {
  const s = sentences(text).find((x) => /\b(?:please |can you |could you |pls )?(?:call|phone|ring)\b(?! me at \d{6})/i.test(x) && (WHEN.test(x) || /\bcall (?:me|us|back)\b/i.test(x)) && !/\b(don'?t|do not|never|will) call\b/i.test(x))
  return s ? { due: promiseIn(`call back ${s}`, now)!.due, quote: s } : null
}
export const INTENTS: Record<string, string> = { ready: 'Ready to join', interested: 'Interested', comparing: 'Comparing colleges', unsure: 'Unsure', not_interested: 'Not interested' }
const SIGNALS: [string, RegExp][] = [
  ['not_interested', /\b(not interested|joined another|joining another|already (?:joined|taken admission)|do not call|don'?t call|stop (?:calling|messaging))\b/i],
  ['ready', /\b(want to (?:join|apply|take admission|confirm)|ready to (?:pay|join|apply)|how (?:do|can) i (?:apply|pay)|(?:submitted|filled)[^.]{0,20}\b(?:form|application)|will apply|accept the offer|book (?:my|the) seat)\b/i],
  ['comparing', /\b(comparing|other colleges?|another college|also (?:looking at|applied)|better package)\b/i],
  ['unsure', /\b(not sure|confus\w*|will think|think about it|need(?:s)? time|discuss (?:it )?(?:at home|with))\b/i],
  ['interested', /\b(interested|looking (?:at|for)|wants?|would like|keen)\b/i],
]
export function intentIn(text: string) { for (const [k, r] of SIGNALS) { const s = sentences(text).find((x) => r.test(x)); if (s) return { level: INTENTS[k], quote: s } } return null }
/** What the student says they have already done. It is offered as a stage change, never made silently. */
export function progressIn(text: string): 'applied' | 'enrolled' | null {
  if (/\b(paid (?:the )?(?:admission |first )?fee|accept(?:ed)? (?:the|my|your) offer|confirmed my seat)\b/i.test(text)) return 'enrolled'
  return /\b(submitted|filled(?: in| out)?|completed|sent)\b[^.]{0,24}\b(form|application)\b/i.test(text) ? 'applied' : null
}

const LINE = /^\s*(counsellor|agent|staff|student|parent|father|mother|caller)\s*:\s*(.+)$/i
export const isTranscript = (t: string) => (t.match(new RegExp(LINE.source, 'gim')) ?? []).length >= 2
/** Reads a call with speakers. A question is open only if the counsellor did not answer it. */
export function readTranscript(text: string) {
  const turns = text.split(/\n+/).map((l) => l.match(LINE)).filter((m): m is RegExpMatchArray => !!m).map((m) => ({ us: /counsellor|agent|staff/i.test(m[1]), who: m[1], text: m[2].trim() }))
  const student = turns.filter((t) => !t.us).map((t) => t.text).join('\n'), ours = turns.filter((t) => t.us).map((t) => t.text).join('\n')
  const questions = turns.flatMap((t, i) => {
    if (t.us) return []
    const reply = turns.slice(i + 1).find((x) => x.us)?.text ?? ''
    return !reply || /\b(check|confirm|find out|get back|not sure|ask (?:the|my)|let you know|send you)\b/i.test(reply) ? questionsIn(t.text) : []
  }).slice(0, 5)
  const facts = factsIn(student), promise = commitmentIn(ours), about = [...new Set(turns.filter((t) => !t.us).map((t) => topicOf(t.text)).filter((x) => x !== 'other'))].slice(0, 3).map((x) => topicLabel(x).toLowerCase())
  const f = (k: string) => facts.find((x) => x.field === k)?.value
  const summary = [about.length ? `Talked about ${about.join(' and ')}.` : 'Spoke with the student.', f('budget') && `Budget is ${f('budget')}.`, f('family') && `${f('family')}.`, f('concern') && `Main worry: ${f('concern')!.toLowerCase()}.`, questions.length && `Still to answer: ${questions[0].text}`].filter(Boolean).join(' ')
  return { student, summary, facts, questions, promise }
}
