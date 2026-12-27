/**
 * The institution's own AI computer. A model runs in one of three places, and never at an outside AI service:
 *   server     EduCRM itself runs in the office, next to Ollama.
 *   office     EduCRM runs elsewhere. A small connector program on an office computer asks for work over HTTPS. Nothing can call in to that computer.
 *   device     The counsellor's own computer, if the manager allows it.
 * Work is sealed while it waits and is erased as soon as it has been read.
 */
import type { Q, Row } from './db.js'
import { open, seal } from './crypto.js'
import { inTurn, notePack, pull, streamChat, type Pack } from './ai.js'
import { finish, packOf, type Job } from './copilot.js'
import { audit } from './audit.js'
import { MODELS } from './models.js'
import { DEMO, DEMO_NAME, demoAnswer, demoStep } from './demo-ai.js'
import type { Shared, User } from './http.js'

export const PICK = MODELS.find((m) => m.pick)!.name
export const TEST_NOTE = 'Spoke to Asha from Jaipur. Budget is around 8 lakh. Her father is worried about the fees. She asked if there is a hostel.'
export interface AiState { connected: boolean; where: 'server' | 'office' | 'demo' | null; machine: string | null; model: string; label: string; device: boolean; seen: string | null; test: { ok: boolean; model: string; ms: number; at: string; found: string[] } | null; needs: string | null; installed: { name: string; size: number }[]; version: string | null; shared: boolean; demo?: true }
export const label = (name: string) => MODELS.find((m) => m.name === name)?.label ?? name
const url = () => process.env.OLLAMA_URL
let look: { at: number; url: string; installed: { name: string; size: number }[]; version: string | null; up: boolean } | null = null
async function here() {
  if (look && look.url === url() && Date.now() - look.at < 10_000) return look
  const get = async (p: string) => (await fetch(`${url()}${p}`, { signal: AbortSignal.timeout(2500) })).json() as any
  try { const [t, v] = await Promise.all([get('/api/tags'), get('/api/version')]); look = { at: Date.now(), url: url()!, up: true, version: v.version ?? null, installed: (t.models ?? []).filter((m: any) => MODELS.some((x) => x.name === m.name)).map((m: any) => ({ name: m.name, size: m.size ?? 0 })) } } catch { look = { at: Date.now(), url: url()!, up: false, version: null, installed: [] } }
  return look
}
export const forget = () => { look = null }
const LIVE = `ai_seen_at>now()-interval '30 seconds'`
export async function aiState(k: Shared, u: Pick<User, 'tenant_id' | 'sandbox'>): Promise<AiState> {
  const [t] = await k.db.tx('educrm_system', {}, (q) => q(`SELECT ai_model, ai_state, ai_seen_at, ai_test, device_ai, ${LIVE} AS live FROM tenants WHERE id=$1`, [u.tenant_id])), model = (t.ai_model ?? process.env.OLLAMA_MODEL ?? PICK) as string
  const base = { model, label: label(model), device: u.sandbox || t.device_ai, seen: t.ai_seen_at, test: t.ai_test, shared: false }
  if (url()) { const h = await here(), has = h.installed.some((m) => m.name === model); return { ...base, connected: h.up && has, where: 'server', machine: 'The EduCRM server', installed: h.installed, version: h.version, needs: !h.up ? 'Ollama is not running on the server.' : !has ? `${label(model)} is not installed yet.` : null } }
  const s = t.ai_state ?? {}, has = (s.models ?? []).some((m: any) => m.name === model)
  if (t.live) return { ...base, connected: !!s.up && has, where: 'office', machine: s.machine ?? 'Office AI computer', installed: s.models ?? [], version: s.version ?? null, needs: !s.up ? 'The connector is running, but Ollama is not.' : !has ? `${label(model)} is not installed yet.` : null }
  if (u.sandbox) { const d = await lender(k); if (d) return { ...base, model: d.model, label: label(d.model), connected: true, where: 'office', machine: 'The practice AI computer', installed: [], version: null, needs: null, shared: true }
    // Nobody lends a computer, so prepared answers show how the work feels. The page calls them a demo everywhere.
    return { ...base, label: DEMO_NAME, demo: true, connected: true, where: 'demo', machine: DEMO, installed: s.demo ?? [{ name: PICK, size: 0 }], version: 'Demo', needs: null } }
  return { ...base, connected: false, where: null, machine: null, installed: [], version: null, needs: t.ai_seen_at ? 'The AI computer has stopped answering. Check that it is on and that the connector is running.' : 'No AI computer is connected yet.' }
}
/** One institution may lend its AI computer to practice offices, which hold invented students only. It never works the other way round. */
const lender = async (k: Shared) => { const [d] = await k.db.tx('educrm_system', {}, (q) => q(`SELECT id, coalesce(ai_model,$1) AS model, ai_state FROM tenants WHERE serves_demo AND NOT is_sandbox AND ${LIVE} ORDER BY ai_seen_at DESC LIMIT 1`, [PICK])); return d && d.ai_state?.up && d.ai_state.models?.some((m: any) => m.name === d.model) ? d : null }

type Work = { task: 'job'; job: Job } | { task: 'test' } | { task: 'install' | 'remove' }
const bound = (r: Row) => `job:${r.tenant_id}:${r.id}`
const packFor = (w: Work): Pack | null => (w.task === 'job' ? packOf(w.job) : w.task === 'test' ? notePack(TEST_NOTE) : null)
export async function start(k: Shared, u: User, w: Work, o: { model: string; student?: string | null; demo?: boolean }) {
  const id = crypto.randomUUID(), row = { id, tenant_id: u.tenant_id }, task = w.task === 'job' ? (w.job.task === 'write' ? w.job.kind : w.job.task) : w.task
  const busy = await k.db.tx('educrm_system', {}, async (q) => {
    await q(`DELETE FROM ai_jobs WHERE tenant_id=$1 AND created_at<now()-interval '7 days'`, [u.tenant_id])
    const [n] = await q(`SELECT count(*)::int AS n FROM ai_jobs WHERE user_id=$1 AND status IN ('queued','running') AND touched_at>now()-interval '60 seconds'`, [u.id])
    if (n.n >= 3) return true
    await q(`INSERT INTO ai_jobs (id,tenant_id,user_id,student_id,task,model,work,stage,status,machine) VALUES ($1,$2,$3,$4,$5,$6,$7,'sending',$8,$9)`, [id, u.tenant_id, u.id, o.student ?? null, task, o.model, seal(JSON.stringify(w), bound(row)), o.demo ? 'running' : 'queued', o.demo ? DEMO : null]); return false
  })
  if (busy) return null
  if (url() && !o.demo) void inHouse(k, row, w, o.model, u.id)
  return id
}
/** Moves a demo task on. Only practice offices have such tasks, and no computer ever receives one. */
async function play(q: Q, tenant: string, user: string, id: string) {
  const [r] = await q(`SELECT j.*, (extract(epoch from clock_timestamp()-j.created_at)*1000)::float8 AS ms FROM ai_jobs j JOIN tenants t ON t.id=j.tenant_id AND t.is_sandbox WHERE j.id=$1 AND j.tenant_id=$2 AND j.user_id=$3 AND j.status='running' AND j.machine=$4 AND j.device_id IS NULL FOR UPDATE OF j`, [id, tenant, user, DEMO]); if (!r) return
  const at = demoStep(r.task, r.model, r.ms), ms = Math.round(r.ms)
  if (!at.over) { if (r.ms > 500) await q(`UPDATE ai_jobs SET stage='generating', words=$2, done=$3, total=$4, touched_at=now() WHERE id=$1`, [id, at.words, at.done, at.total]); return }
  const w = JSON.parse(open(r.work, bound(r))) as Work; let out: unknown = null
  if (w.task === 'job') out = demoAnswer(w.job, ms)
  else if (w.task === 'test') { const found = ['budget', 'location', 'concern']; out = { ok: true, found }; await q(`UPDATE tenants SET ai_test=$2 WHERE id=$1`, [tenant, JSON.stringify({ ok: true, model: r.model, ms, at: new Date().toISOString(), found })]) }
  else { const [t] = await q(`SELECT ai_state FROM tenants WHERE id=$1 FOR UPDATE`, [tenant]), had = ((t.ai_state?.demo ?? [{ name: PICK, size: 0 }]) as { name: string; size: number }[]).filter((m) => m.name !== r.model); await q(`UPDATE tenants SET ai_state=$2 WHERE id=$1`, [tenant, JSON.stringify({ demo: w.task === 'install' ? [...had, { name: r.model, size: at.total }] : had })]) }
  await q(`UPDATE ai_jobs SET status='done', stage=$3, result=$2, work=NULL, done=$4, total=$4, finished_at=now(), touched_at=now() WHERE id=$1`, [id, seal(JSON.stringify({ out, ms }), bound(r)), w.task === 'job' ? 'waiting' : 'done', at.total])
}
const touch = (k: Shared, id: string, x: { stage?: string; words?: number; done?: number; total?: number }) => k.db.tx('educrm_system', {}, (q) => q(`UPDATE ai_jobs SET stage=coalesce($2,stage), words=coalesce($3,words), done=coalesce($4,done), total=coalesce($5,total), touched_at=now() WHERE id=$1 AND status='running'`, [id, x.stage ?? null, x.words ?? null, x.done ?? null, x.total ?? null]))
/** At most two updates a second, and never two at once. */
export const calm = (send: (x: any) => Promise<unknown>) => { let last = 0, busy = false; return (x: any) => { if (busy || Date.now() - last < 500) return; busy = true; last = Date.now(); send(x).catch(() => {}).finally(() => { busy = false }) } }
async function inHouse(k: Shared, row: { id: string; tenant_id: string }, w: Work, model: string, user: string) {
  try {
    await inTurn(user, async () => {
      await k.db.tx('educrm_system', {}, (q) => q(`UPDATE ai_jobs SET status='running', stage='generating', started_at=now(), touched_at=now(), machine='The EduCRM server' WHERE id=$1`, [row.id]))
      const t0 = Date.now(), tell = calm((x) => touch(k, row.id, x)), pack = packFor(w)
      if (pack) return complete(k, row.id, { raw: await streamChat(url()!, pack, model, (words) => tell({ words })), ms: Date.now() - t0 })
      if (w.task === 'install') await pull(url()!, model, (done, total) => tell({ done, total }))
      else { const r = await fetch(`${url()}/api/delete`, { method: 'DELETE', body: JSON.stringify({ model }) }); if (!r.ok) throw new Error('remove') }
      forget(); return complete(k, row.id, { raw: '', ms: Date.now() - t0 })
    })
  } catch (e) { await complete(k, row.id, { error: reason(e) }).catch(() => {}) }
}
export const reason = (e: unknown) => { const x = e as Error; return x.name === 'Busy' ? 'The model is busy with other people’s work. Try again in a moment.' : x.name === 'TimeoutError' ? 'The model took too long.' : x.message === 'download' ? 'The download stopped. Try again: it continues where it left off.' : 'The model did not answer.' }
/** Checks the answer against the text it was given. The check runs here, whoever ran the model. */
export async function complete(k: Shared, id: string, x: { raw?: string; ms?: number; error?: string }) {
  await k.db.tx('educrm_system', {}, async (q) => {
    const [r] = await q(`SELECT * FROM ai_jobs WHERE id=$1 AND status='running' FOR UPDATE`, [id]); if (!r) return
    const fail = async (error: string) => { await q(`UPDATE ai_jobs SET status='failed', stage='failed', error=$2, work=NULL, finished_at=now(), touched_at=now() WHERE id=$1`, [id, error]); if (r.task === 'test') await q(`UPDATE tenants SET ai_test=$2 WHERE id=$1`, [r.tenant_id, JSON.stringify({ ok: false, model: r.model, ms: x.ms ?? 0, at: new Date().toISOString(), found: [], error })]) }
    if (x.error) return fail(x.error)
    const w = JSON.parse(open(r.work, bound(r))) as Work, ms = Math.round(x.ms ?? 0); let out: any = null
    if (w.task === 'job' || w.task === 'test') {
      try { out = finish(w.task === 'job' ? w.job : { task: 'note', text: TEST_NOTE }, x.raw ?? '', r.model, ms) } catch { return fail('The model’s answer was not in the right form, so EduCRM dropped it.') }
      if (w.task === 'test') {
        // Graded on the model's own reading, before the fixed rules add anything.
        let own: string[] = []; try { own = (JSON.parse(x.raw ?? '{}').facts ?? []).map((f: any) => String(f.field)) } catch { /* Not reached: finish has already read it. */ }
        const found = ['budget', 'location', 'concern'].filter((f) => own.includes(f)), ok = found.length >= 2
        await q(`UPDATE tenants SET ai_test=$2 WHERE id=$1`, [r.tenant_id, JSON.stringify({ ok, model: r.model, ms, at: new Date().toISOString(), found })])
        if (ok) { const [t] = await q(`UPDATE tenants SET activated_at=now() WHERE id=$1 AND auto_open AND test_mode AND activated_at IS NULL RETURNING id`, [r.tenant_id]); if (t) await audit(q, 'educrm_system', { tenant: r.tenant_id, name: r.machine ?? 'AI computer', role: 'system', ip: '' }, { action: 'setup.changed', detail: { opened: true } }) }
        out = { ok, found }
      }
    }
    await q(`UPDATE ai_jobs SET status='done', stage=$3, result=$2, work=NULL, finished_at=now(), touched_at=now(), done=total WHERE id=$1`, [id, seal(JSON.stringify({ out, ms }), bound(r)), w.task === 'job' ? 'waiting' : 'done'])
  })
}
export async function read(q: Q, u: User, id: string) {
  if (u.sandbox) await play(q, u.tenant_id, u.id, id)
  // A job nobody answers must end by itself, so nobody waits for ever.
  await q(`UPDATE ai_jobs SET status='failed', stage='failed', work=NULL, finished_at=now(), error=CASE WHEN status='queued' THEN 'The AI computer did not take this work. Check that the connector is running.' ELSE 'The AI computer stopped in the middle.' END WHERE id=$1 AND ((status='queued' AND created_at<now()-interval '40 seconds') OR (status='running' AND touched_at<now()-interval '90 seconds'))`, [id])
  const [r] = await q(`SELECT *, (SELECT count(*)::int FROM ai_jobs b WHERE b.status IN ('queued','running') AND b.created_at<a.created_at AND b.touched_at>now()-interval '60 seconds') AS ahead FROM ai_jobs a WHERE id=$1 AND tenant_id=$2 AND user_id=$3`, [id, u.tenant_id, u.id])
  if (!r) return null
  const x = r.result ? JSON.parse(open(r.result, bound(r))) : null
  return { id: r.id as string, student: r.student_id as string | null, status: r.status as string, stage: r.stage as string, task: r.task as string, model: r.model as string, label: r.machine === DEMO && u.sandbox ? DEMO_NAME : label(r.model), machine: r.machine as string | null, words: r.words as number, done: Number(r.done), total: Number(r.total), ahead: r.ahead as number, error: r.error as string | null, seconds: Math.round((+new Date(r.finished_at ?? Date.now()) - +new Date(r.created_at)) / 100) / 10, result: x?.out ?? null }
}

/** The connector asks for the next piece of work: its own institution's, or an invented one from a practice office if the manager lends the computer. */
export async function take(q: Q, tenant: string, machine: string, device: string) {
  const [r] = await q(`UPDATE ai_jobs SET status='running', stage='generating', machine=$2, device_id=$3, started_at=now(), touched_at=now() WHERE id=(SELECT j.id FROM ai_jobs j JOIN tenants t ON t.id=j.tenant_id WHERE j.status='queued' AND j.created_at>now()-interval '40 seconds' AND (j.tenant_id=$1 OR (t.is_sandbox AND j.task NOT IN ('install','remove','test') AND EXISTS (SELECT 1 FROM tenants m WHERE m.id=$1 AND m.serves_demo))) ORDER BY (j.tenant_id=$1) DESC, j.created_at LIMIT 1 FOR UPDATE OF j SKIP LOCKED) RETURNING *`, [tenant, machine, device])
  if (!r) return null
  const w = JSON.parse(open(r.work, bound(r))) as Work
  return { id: r.id, task: w.task, model: r.model, pack: packFor(w) }
}
