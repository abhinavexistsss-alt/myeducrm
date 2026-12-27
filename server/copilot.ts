/** Every use of a model passes through here: what it may read, how its answer is checked, and what happens without it. */
import { open, seal } from './crypto.js'
import { scrub } from './privacy.js'
import { DEFAULT_MODEL, askPack, finishAsk, finishNote, finishWrite, inTurn, notePack, rules, runOffice, why, writePack, type Item, type Kind, type Pack } from './ai.js'

export type Job = { task: 'note'; text: string } | { task: 'ask'; text: string; items: Item[]; about: 'student' | 'team' } | { task: 'write'; kind: Kind; text: string; items: Item[] }
export const packOf = (j: Job): Pack => (j.task === 'note' ? notePack(j.text) : j.task === 'write' ? writePack(j.kind, j.items, j.text) : askPack(j.text, j.items, j.about))
/** Lines that share the question's own words. Shown when a model finds no answer, so the person has somewhere to look. */
const near = (q: string, items: Item[]) => { const words = q.toLowerCase().match(/[\p{L}\p{N}]{5,}/gu)?.filter((w) => !/^(which|where|there|their|about|would|could|should|student)$/.test(w)) ?? []; return items.map((i) => ({ i, n: words.filter((w) => i.text.toLowerCase().includes(w.slice(0, 6))).length })).filter((x) => x.n).sort((a, b) => b.n - a.n).slice(0, 2).map((x) => x.i) }
/** Checks a raw model answer against the text it was given. The same check runs wherever the model ran. */
export function finish(j: Job, raw: string, model: string, ms: number) {
  if (j.task === 'note') return finishNote(raw, j.text, model, ms)
  if (j.task === 'write') { const w = finishWrite(raw, j.items); return { found: w.found, text: w.found ? w.text : 'The model’s answer could not be confirmed from the record, so EduCRM dropped it.', points: w.points, dropped: w.dropped, list: j.items.filter((i) => w.lines.includes(i.n)).slice(0, 6).map((i) => ({ text: i.text.slice(0, 240), source: i.id })), engine: 'local-model', model, ms } }
  const a = finishAsk(raw, j.items), show = a.lines.length ? j.items.filter((i) => a.lines.includes(i.n)) : near(j.text, j.items); return { found: a.found, text: a.lines.length || !show.length ? a.text : `${a.text} The closest lines are below.`, list: show.map((i) => ({ text: i.text.slice(0, 240), source: i.id })), engine: 'local-model', model, ms, basis: a.basis }
}
export async function run(j: Job, model: string | null, user: string) {
  const t0 = Date.now(), name = model ?? process.env.OLLAMA_MODEL ?? DEFAULT_MODEL
  return finish(j, await inTurn(user, () => runOffice(packOf(j), name)), name, Date.now() - t0)
}
export const without = (j: Job, e?: unknown) => (j.task === 'note' ? { ...rules(j.text), ...(e ? { fallback: why(e) } : {}) } : null)
/**
 * For a model on the counsellor's own computer. The browser gets the text to run and a sealed ticket.
 * The ticket carries the original text back, so a changed page cannot swap the source its answer is checked against.
 */
export const ticket = (j: Job, bound: string) => ({ pack: packOf(j), ticket: seal(JSON.stringify({ j, exp: Date.now() + 5 * 60_000 }), `ai:${bound}`) })
export function redeem(t: string, bound: string): Job | null {
  try { const x = JSON.parse(open(t, `ai:${bound}`)); return x.exp > Date.now() ? x.j : null } catch { return null }
}
export const cleanQuestion = (t: string) => scrub(t).clean
