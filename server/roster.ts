/**
 * One list, one meaning. Every number on every page is the length of a group defined here, and the student list filters by the same group.
 * A count and the list behind it can therefore never use different rules.
 */
import type { Row } from './db.js'
import { ABOUT, span, type Next } from './next.js'
import { topicLabel } from './insight.js'

export type Member = Row & { next: Next; topics: string[]; worries: string[]; asks: { topic: string; text: string; at: any; ready: boolean }[] }
export const isActive = (r: Row) => r.stage !== 'enrolled' && r.stage !== 'lost'
const H = 3600_000, ago = (d: any) => (Date.now() - +new Date(d)) / H
export const putOff = (s: Row) => s.moves - (s.tries ?? 0) > 1 && s.first_due && ago(s.first_due) > 24
export const GROUPS: Record<string, { label: string; meaning: string; has: (r: Member) => boolean; because: (r: Member) => string }> = {
  active: { label: 'Active students', meaning: 'Everyone who has not enrolled or left.', has: isActive, because: (r) => r.next.title },
  todo: { label: 'Need something from us', meaning: 'Students with a next step for a counsellor.', has: (r) => isActive(r) && r.next.by !== 'none', because: (r) => r.next.why },
  late: { label: 'Late', meaning: 'A promise to the student has passed its time.', has: (r) => isActive(r) && r.next.kind === 'late', because: (r) => `“${r.promise}” is ${span(ago(r.due_at))} late.` },
  overdue: { label: 'Over a day late or put off', meaning: 'Late by more than a day, moved again and again, or closed with no contact.', has: (r) => isActive(r) && !r.escalated && !!(r.dropped || (r.due_at && (ago(r.due_at) > 24 || putOff(r)))), because: (r) => r.dropped ? `“${r.dropped}” was closed late and nobody contacted the student.` : putOff(r) ? `“${r.promise}” was moved ${r.moves} times. It was first due ${span(ago(r.first_due))} ago.` : `“${r.promise}” is ${span(ago(r.due_at))} late.` },
  unanswered: { label: 'Waiting for an answer', meaning: 'The student asked something and nobody has answered.', has: (r) => isActive(r) && r.questions > 0, because: (r) => `Asked ${span(ago(r.waiting_since))} ago: “${r.question}”` },
  first: { label: 'Waiting for a first reply', meaning: 'New enquiries nobody has written to yet.', has: (r) => isActive(r) && r.stage === 'new' && !r.last_outbound_at, because: (r) => `Arrived ${span(ago(r.created_at))} ago with no reply yet.` },
  quiet: { label: 'Gone quiet', meaning: 'Too long at one step, with no conversation.', has: (r) => isActive(r) && r.next.kind === 'stalled', because: (r) => r.next.why },
  papers: { label: 'Papers missing', meaning: 'Applied, but some documents are missing.', has: (r) => isActive(r) && r.next.kind === 'documents', because: (r) => r.next.why },
  help: { label: 'Help requested', meaning: 'A counsellor asked the Team Lead for help.', has: (r) => isActive(r) && !!r.escalated, because: (r) => r.escalation_note ?? '' },
  unassigned: { label: 'No counsellor', meaning: 'Nobody owns these students yet.', has: (r) => isActive(r) && !r.owner_id, because: (r) => r.allocation_reason || 'Waiting to be given to a counsellor.' },
  long: { label: 'Over ten days at one step', meaning: 'At the same step for more than ten days.', has: (r) => isActive(r) && ago(r.stage_since) > 240, because: (r) => `At this step for ${span(ago(r.stage_since))}.` },
  ontrack: { label: 'On track', meaning: 'Active, not late and not quiet.', has: (r) => isActive(r) && r.next.kind !== 'late' && r.next.kind !== 'stalled', because: (r) => r.next.title },
}
export const count = (rows: Member[]) => Object.fromEntries(Object.entries(GROUPS).map(([k, g]) => [k, rows.filter(g.has).length])) as Record<string, number>
export interface Filter { group?: string; stage?: string; owner?: string; team?: string; topic?: string; noanswer?: boolean; worry?: string; programme?: string; source?: string; search?: string }
const text = (s: string) => s.toLowerCase().trim()
export function pick(rows: Member[], f: Filter) {
  const find = f.search && text(f.search).replace(/[%_]/g, '')
  return rows.filter((r) => (!f.group || GROUPS[f.group].has(r)) && (!f.stage || r.stage === f.stage) && (!f.owner || (f.owner === 'none' ? !r.owner_id : r.owner_id === f.owner)) && (!f.team || r.team_id === f.team)
    && (!f.topic || (isActive(r) && r.topics.includes(f.topic))) && (!f.noanswer || (isActive(r) && r.asks.some((a) => !a.ready && (!f.topic || a.topic === f.topic)))) && (!f.worry || (isActive(r) && r.worries.includes(f.worry))) && (!f.programme || r.programme === f.programme) && (!f.source || r.source === f.source)
    && (!find || text(r.name).includes(find) || text(r.programme).includes(find)))
}
/**
 * Turns a line of advice into the exact students it speaks about. The AI never chooses where a link goes: names, steps and words in the line
 * are matched here with the students this person may see, and the number on the link is counted from the same list that opens.
 */
const SPEAK: [RegExp, string][] = [[/\blate\b|overdue|missed/i, 'late'], [/first reply|without a reply|untouched|new without/i, 'first'], [/unanswered|waiting for an answer|to answer|questions?\b/i, 'unanswered'], [/more than ten days|stuck|stalled/i, 'long'], [/quiet/i, 'quiet'], [/without a counsellor|no counsellor|unassigned/i, 'unassigned'], [/help requested|asked for help|need(s|ed)? help/i, 'help'], [/document|papers/i, 'papers'], [/on track/i, 'ontrack'], [/active students|need something/i, 'todo']]
export function where(line: string, rows: Member[], team: { id: string; name: string }[], steps: Record<string, string>): { label: string; to: string }[] {
  const has = (w: string) => w.length > 2 && new RegExp(`(^|[^\\p{L}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}])`, 'u').test(line), out: { label: string; to: string }[] = [], first = (n: string) => n.split(' ')[0]
  const open = (f: Filter, say: (n: number) => string, name?: string) => { const n = pick(rows, f).length; if (n) out.push({ label: say(n), to: `students?${new URLSearchParams({ ...(f as Record<string, string>), ...(name ? { name } : {}) })}` }) }, some = (n: number) => `${n} ${n === 1 ? 'student' : 'students'}`
  const full = rows.filter((r) => has(r.name)), known = full.length ? full : rows.filter((r) => isActive(r) && has(first(r.name)) && !team.some((t) => first(t.name) === first(r.name)))
  for (const r of known.slice(0, 3)) out.push({ label: `Open ${r.name}`, to: `student/${r.id}` })
  const group = SPEAK.find(([w]) => w.test(line))?.[1], who = team.filter((t) => has(t.name) || has(first(t.name))).slice(0, 3), low = line.toLowerCase()
  if (who.length) { for (const t of who) { const n = out.length; if (group) open({ owner: t.id, group }, (x) => `${first(t.name)}: ${some(x)}, ${GROUPS[group].label.toLowerCase()}`, t.name); if (out.length === n) open({ owner: t.id }, (x) => `${first(t.name)}: ${some(x)}`, t.name) } return out.slice(0, 4) }
  if (known.length) return out
  const step = Object.entries(steps).find(([, l]) => has(l))?.[0], worry = [...new Set(rows.flatMap((r) => r.worries))].find((w) => low.includes(w.toLowerCase())), programme = [...new Set(rows.map((r) => r.programme).filter(Boolean))].sort((x, y) => y.length - x.length).find((p) => low.includes(p.toLowerCase())), topic = [...new Set(rows.flatMap((r) => r.topics))].find((t) => t !== 'other' && low.includes(topicLabel(t).toLowerCase()))
  if (step) open({ stage: step, ...(group === 'long' || /ten days/.test(low) ? { group: 'long' } : {}) }, (n) => `${some(n)} at ${steps[step]}`)
  else if (programme) open({ programme, ...(group && group !== 'todo' ? { group } : {}) }, (n) => `${some(n)}, ${programme}`)
  else if (/worr|concern/i.test(line) && worry) open({ worry }, (n) => `${some(n)} worried about ${worry.toLowerCase()}`)
  else if (topic) open({ topic }, (n) => `${some(n)} asking about ${topicLabel(topic).toLowerCase()}`)
  else if (worry) open({ worry }, (n) => `${some(n)} worried about ${worry.toLowerCase()}`)
  else if (group) open({ group }, (n) => `${some(n)}, ${GROUPS[group].label.toLowerCase()}`)
  return out
}
export const because = (r: Member, f: Filter) => f.group ? GROUPS[f.group].because(r) : f.topic ? r.asks.filter((a) => a.topic === f.topic).slice(0, 1).map((a) => `Asked ${span(ago(a.at))} ago: “${a.text}”`)[0] ?? `Asked about ${ABOUT[f.topic] ?? topicLabel(f.topic).toLowerCase()}.` : f.worry ? `Worried about ${f.worry.toLowerCase()}.` : ''
