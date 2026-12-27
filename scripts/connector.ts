/**
 * Connects this office computer's own Ollama to EduCRM. It only makes outgoing HTTPS requests, so no port is opened and nobody can reach Ollama from outside.
 * First time:  npm run connector -- https://your-educrm-address REGISTRATION-CODE
 * After that:  npm run connector
 */
import { createHash, webcrypto as wc } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pull, streamChat } from '../server/ai.js'
import { calm } from '../server/office-ai.js'

const file = process.env.EDUCRM_CONNECTOR_FILE ?? '.connector/connector.json', ollama = process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434', [address, code] = process.argv.slice(2)
const say = (t: string) => console.log(`${new Date().toLocaleTimeString('en-IN')}  ${t}`)
if (!/^http:\/\/(127\.0\.0\.1|localhost|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ollama)) throw new Error('OLLAMA_URL must be on this computer or in the office network.')
const pub = ({ kty, crv, x, y }: JsonWebKey) => ({ kty, crv, x, y })
if (address && code) {
  const base = address.replace(/\/+$/, ''); if (!/^https:\/\//.test(base) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(base)) throw new Error('The EduCRM address must start with https://')
  const k = (await wc.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair, key = await wc.subtle.exportKey('jwk', k.privateKey)
  const r = await fetch(`${base}/api/enrol`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, publicKey: pub(await wc.subtle.exportKey('jwk', k.publicKey)) }) }), j = (await r.json()) as any
  if (!r.ok) { console.error(j.message ?? 'EduCRM refused this code.'); process.exit(1) }
  mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, JSON.stringify({ base, device: j.device, key }), { mode: 0o600 }); chmodSync(file, 0o600); say('This computer is registered.')
}
if (!existsSync(file)) { console.error('Not registered yet. In EduCRM, open Local AI, press “Connect an AI computer”, and use the command shown there.'); process.exit(1) }
const { base, device, key } = JSON.parse(readFileSync(file, 'utf8')) as { base: string; device: string; key: JsonWebKey }, sign = await wc.subtle.importKey('jwk', key, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
const call = async (p: string, b: object) => {
  const raw = JSON.stringify(b), ts = String(Date.now()), nonce = wc.randomUUID(), m = ['POST', p, ts, nonce, createHash('sha256').update(raw).digest('hex')].join('\n')
  const sig = Buffer.from(await wc.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, sign, Buffer.from(m))).toString('base64')
  const r = await fetch(base + p, { method: 'POST', signal: AbortSignal.timeout(25_000), headers: { 'content-type': 'application/json', 'x-device': device, 'x-ts': ts, 'x-nonce': nonce, 'x-sig': sig }, body: raw })
  const j = (await r.json().catch(() => ({}))) as any; if (!r.ok) throw Object.assign(new Error(j.message ?? `status ${r.status}`), { code: j.error }); return j
}
const state = async () => { try { const get = async (p: string) => (await fetch(ollama + p, { signal: AbortSignal.timeout(3000) })).json() as any, [t, v] = await Promise.all([get('/api/tags'), get('/api/version')]); return { up: true, version: v.version ?? null, models: (t.models ?? []).slice(0, 20).map((m: any) => ({ name: m.name, size: m.size ?? 0 })) } } catch { return { up: false, version: null, models: [] } } }
const NAMES: Record<string, string> = { job: 'Reading for a member of staff', test: 'Running the check', install: 'Downloading a model', remove: 'Removing a model' }
let going = true, wait = 1000, shown = ''; for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, () => { going = false; say('Stopping.'); setTimeout(() => process.exit(0), 300) })
async function work(j: any) {
  const t0 = Date.now(), tell = calm((x) => call('/api/connector/progress', { id: j.id, ...x })); say(`${NAMES[j.task] ?? j.task}: ${j.model}`) // Never the text itself: it stays out of the screen and any log.
  try {
    if (j.pack) await call('/api/connector/done', { id: j.id, raw: await streamChat(ollama, j.pack, j.model, (words) => tell({ words })), ms: Date.now() - t0 })
    else if (j.task === 'install') { await pull(ollama, j.model, (done, total) => tell({ done, total })); await call('/api/connector/done', { id: j.id, ms: Date.now() - t0 }) }
    else { const r = await fetch(`${ollama}/api/delete`, { method: 'DELETE', body: JSON.stringify({ model: j.model }) }); if (!r.ok) throw new Error('remove'); await call('/api/connector/done', { id: j.id, ms: Date.now() - t0 }) }
    say(`Done in ${((Date.now() - t0) / 1000).toFixed(1)} s`)
  } catch (e) { const x = e as Error; say(`This one failed: ${x.name === 'TimeoutError' ? 'too slow' : x.message}`); await call('/api/connector/done', { id: j.id, error: x.name === 'TimeoutError' ? 'slow' : x.message === 'download' ? 'download' : 'down' }).catch(() => {}) }
}
say(`Connecting to ${base}`)
let installing: Promise<void> | null = null
while (going) {
  try {
    const s = await state(), { job } = await call('/api/connector/next', s); wait = 1000
    const now = s.up ? `Connected. Ollama ${s.version} is ready.` : 'Connected, but Ollama is not running on this computer.'; if (now !== shown) say(shown = now)
    if (job?.task === 'install') installing = work(job).finally(() => { installing = null }) // A download must not stop other work.
    else if (job) await work(job)
  } catch (e) { const x = e as Error & { code?: string }; if (['device_revoked', 'device_unknown'].includes(x.code ?? '')) { say(`EduCRM refused this computer: ${x.message}`); process.exit(1) } if (shown !== x.message) say(`No connection: ${shown = x.message}. Trying again.`); await new Promise((r) => setTimeout(r, wait)); wait = Math.min(wait * 2, 15_000) }
}
void installing
