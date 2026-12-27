/** Where thinking happens: the office AI computer, or this computer. Never an outside company. Nothing here pretends: without a model there is no AI answer. */
import { api, ApiError } from './api'

const LOCAL = 'http://127.0.0.1:11434'
export type Where = 'office' | 'device'
export const place = { get: (): { where: Where; model: string } => { try { return { where: 'office', model: '', ...JSON.parse(localStorage.getItem('educrm-ai') ?? '{}') } } catch { return { where: 'office', model: '' } } }, set: (v: { where: Where; model: string }) => localStorage.setItem('educrm-ai', JSON.stringify(v)) }
export const onDevice = () => { const p = place.get(); return p.where === 'device' && !!p.model }

export interface Step { task: string; stage: 'preparing' | 'sending' | 'generating' | 'waiting' | 'done' | 'saved' | 'dismissed' | 'failed'; label: string; machine: string; words: number; ahead: number; began: number; seconds?: number; error?: string; done?: number; total?: number }
type Body = { task: string; student?: string; note?: string; ask?: string; wish?: string }
export interface Result { id: string | null; result: any }

/** Everything that the AI is doing for this person now, so the top of the page can show it wherever they are. */
const live = new Map<number, Step>(), watchers = new Set<() => void>()
let shown: Step[] = [], n = 0
export const activity = { get: () => shown, watch: (f: () => void) => { watchers.add(f); return () => { watchers.delete(f) } } }
const put = (key: number, s: Step | null) => { if (s) live.set(key, s); else live.delete(key); shown = [...live.values()]; watchers.forEach((f) => f()) }
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Follows a job on the server until it ends, and reports each real step. */
export async function follow(id: string, first: Step, on: (s: Step) => void): Promise<Result> {
  for (let s = first, fails = 0; ; ) {
    await wait(s.stage === 'generating' ? 700 : 500)
    let r: any; try { r = await api.get(`/ai/jobs/${id}`); fails = 0 } catch (e) { if (e instanceof ApiError && e.status < 500 || ++fails > 4) throw e; continue }
    s = { ...s, stage: r.stage, words: r.words, ahead: r.ahead, machine: r.machine ?? s.machine, label: r.label, seconds: r.seconds, done: r.done, total: r.total, error: r.error ?? undefined }; on(s)
    if (r.status === 'failed') throw new ApiError(409, 'ai_failed', r.error)
    if (r.status === 'done') return { id, result: r.result }
  }
}
export async function think(body: Body, on: (s: Step) => void = () => {}): Promise<Result> {
  const key = ++n, p = place.get(), dev = onDevice(), say = (s: Step) => { on(s); put(key, ['waiting', 'done', 'failed'].includes(s.stage) ? null : s) }
  let s: Step = { task: body.task, stage: 'preparing', label: dev ? p.model : 'the local model', machine: dev ? 'This computer' : 'The AI computer', words: 0, ahead: 0, began: Date.now() }
  say(s)
  try {
    const r = await api.post('/ai/jobs', dev ? { ...body, device: true } : body)
    if (!r.ticket) { s = { ...s, stage: 'sending', label: r.label, machine: r.machine }; say(s); return await follow(r.id, s, say) }
    s = { ...s, stage: 'sending' }; say(s)
    const raw = await chat(p.model, r.pack, (words) => { s = { ...s, stage: 'generating', words }; say(s) })
    const result = await api.post('/copilot/finish', { ticket: r.ticket, raw, model: p.model, ms: Date.now() - s.began })
    if (result.engine !== 'local-model') throw new Error('The model’s answer could not be checked, so EduCRM dropped it.') // Never pass the rules' reading off as the model's.
    s = { ...s, stage: 'waiting', seconds: (Date.now() - s.began) / 1000 }; say(s); return { id: null, result }
  } catch (e) { say({ ...s, stage: 'failed', error: (e as Error).message, seconds: (Date.now() - s.began) / 1000 }); throw e } finally { put(key, null) }
}
/** Tells the server what the person decided. The AI's words are erased there. Only approved words live on, in the record. */
export const decide = (id: string | null, decision: 'approved' | 'dismissed' | 'read') => (id && id !== 'device' ? api.post(`/ai/jobs/${id}/decided`, { decision }).catch(() => {}) : Promise.resolve())

async function chat(model: string, pack: any, on: (words: number) => void) {
  let r: Response
  try { r = await fetch(`${LOCAL}/api/chat`, { method: 'POST', signal: AbortSignal.timeout(120_000), body: JSON.stringify({ model, stream: true, think: false, keep_alive: '30m', ...pack }) }) } catch { throw new Error('The model on this computer did not answer. Check that Ollama is open.') } // nosemgrep: react-insecure-request -- this computer only, nothing crosses a network
  if (!r.ok) throw new Error('The model on this computer did not answer.')
  const rd = r.body!.pipeThrough(new TextDecoderStream()).getReader(); let out = '', rest = ''
  for (;;) { const { value, done } = await rd.read(); if (done) return out; rest += value; const ls = rest.split('\n'); rest = ls.pop()!; for (const l of ls.filter(Boolean)) out += JSON.parse(l).message?.content ?? ''; on(out.split(/\s+/).length) }
}
export const local = {
  async state() { const [v, t] = await Promise.all(['/api/version', '/api/tags'].map((x) => fetch(LOCAL + x, { signal: AbortSignal.timeout(3000) }).then((r) => r.json()))); return { version: v.version as string, models: (t.models as any[]).map((m) => ({ name: m.name as string, size: m.size as number })) } },
  async pull(model: string, on: (done: number, total: number) => void, signal: AbortSignal) {
    const r = await fetch(`${LOCAL}/api/pull`, { method: 'POST', body: JSON.stringify({ model }), signal }), rd = r.body!.pipeThrough(new TextDecoderStream()).getReader(); let rest = '', top = 0 // nosemgrep: react-insecure-request -- this computer only, nothing crosses a network
    for (;;) { const { value, done } = await rd.read(); if (done) return; rest += value; const ls = rest.split('\n'); rest = ls.pop()!; for (const l of ls.filter(Boolean)) { const j = JSON.parse(l); if (j.error) throw new Error(j.error); if (j.total >= top) { top = j.total; on(j.completed ?? 0, j.total) } } }
  },
  remove: (model: string) => fetch(`${LOCAL}/api/delete`, { method: 'DELETE', body: JSON.stringify({ model }) }).then((r) => { if (!r.ok) throw new Error('This model could not be removed.') }), // nosemgrep: react-insecure-request -- this computer only, nothing crosses a network
  async test(model: string) { const t = performance.now(), r = await fetch(`${LOCAL}/api/chat`, { method: 'POST', body: JSON.stringify({ model, stream: false, think: false, messages: [{ role: 'user', content: 'Reply with the word ready.' }], options: { num_predict: 8 } }) }); if (!r.ok) throw new Error('The model did not answer.'); await r.json(); return Math.round(performance.now() - t) }, // nosemgrep: react-insecure-request -- this computer only, nothing crosses a network
}
/** Names the author of a text: a local model, or fixed rules. The two are never mixed up. */
const label = (m: string) => { const x = /^([a-z]+)([\d.]*)(?:-coder)?:(\w+)/i.exec(m); return x ? `${x[1][0].toUpperCase()}${x[1].slice(1)} ${x[2]} ${x[3].toUpperCase()}`.replace('  ', ' ') : m }
export const credit = (d: any) => (d.engine === 'demo' ? 'Prepared demo answer. No AI model ran. In your own office, a model on your own computer writes this.' : d.engine === 'local-model' ? `AI draft by ${label(d.model)} on ${onDevice() ? 'this computer' : 'the office AI computer'}, ${(d.ms / 1000).toFixed(1)} seconds. ${d.basis === 'conversation' ? 'It comes from the conversation and is not a decision by the college. ' : ''}EduCRM checked its figures and quotes, not every word.` : 'Found by fixed rules, not by AI.')
