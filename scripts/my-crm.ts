/**
 * Opens EduCRM on this Mac. Nothing has to be typed from a terminal.
 *   npm run my-crm                       your own institution. The first time it is empty, and you set it up as its owner.
 *   npm run my-crm -- practice           the test institution with invented students, as its manager
 *   npm run my-crm -- practice ananya    the same, as another of its ten people
 * It also connects the AI on this Mac. Keep the window open: the AI works while it runs.
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { audit } from '../server/audit.js'
import { sha256 } from '../server/crypto.js'
import type { Q, Row } from '../server/db.js'
import { DEFAULT_MODEL } from '../server/ai.js'
import { newCode, readable } from '../server/seed.js'
import { openDb } from '../server/start.js'

const stop = (t: string): never => { console.error(`\n${t}`); process.exit(1) }, say = (t: string) => console.log(t), rest = (ms: number) => new Promise((r) => setTimeout(r, ms))
const base = 'https://educrm-alpha.vercel.app', args = process.argv.slice(2), only = args.includes('--prepare'), practice = args.includes('practice') || only, first = (args.find((x) => x !== 'practice' && !x.startsWith('--')) ?? '').toLowerCase()
if (!process.env.DATABASE_URL) stop('This works only on the computer that holds the live settings.')
if (!practice) { await own(); }
if (!existsSync('.accounts/live.json')) stop('Make the test accounts first: npm run accounts:live -- create')
const x = JSON.parse(readFileSync('.accounts/live.json', 'utf8')) as { tenant: string; people: { name: string; role: string; email: string; password: string }[] }
const me = x.people.find((p) => (first ? p.name.toLowerCase().startsWith(first) : p.role === 'manager')) ?? stop(`Nobody is called “${first}”. Choose one of: ${x.people.map((p) => p.name.split(' ')[0]).join(', ')}.`)
const ip = (await (await fetch('https://api.ipify.org', { signal: AbortSignal.timeout(8000) })).text().catch(() => '')).trim(); if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) stop('This Mac’s internet address could not be read. Check the connection and try again.')
const db = await openDb(), sys = <T,>(fn: (q: Q) => Promise<T>) => db.tx('educrm_system', {}, fn), tenant = async () => (await sys((q) => q(`SELECT activated_at, ai_test, ai_seen_at>now()-interval '30 seconds' AS seen, coalesce(ai_model,$2) AS model FROM tenants WHERE id=$1 AND test_mode`, [x.tenant, DEFAULT_MODEL])))[0] as Row | undefined
if (!(await tenant())) stop('The test institution is not on the live site. Make it with: npm run accounts:live -- create')
await sys((q) => q(`INSERT INTO networks (tenant_id,label,cidr) SELECT $1,'Your network',$2::inet::cidr WHERE NOT EXISTS (SELECT 1 FROM networks WHERE tenant_id=$1 AND $2::inet <<= cidr)`, [x.tenant, ip])); say('1. This network is allowed.')

// The AI computer. The key made the first time is used again.
const file = '.connector/connector.json', known = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null, ok = known?.base === base && (await sys((q) => q(`SELECT 1 AS y FROM devices WHERE id=$1 AND tenant_id=$2 AND status='active'`, [known.device, x.tenant]))).length > 0
const code = ok ? [] : [base, await sys((q) => newCode(q, x.tenant, 'AI on this Mac', null, 'connector'))]
const ai = spawn(process.execPath, ['--import', 'tsx', 'scripts/connector.ts', ...code], { stdio: ['ignore', 'pipe', 'inherit'], env: { PATH: process.env.PATH, HOME: process.env.HOME } }); let quiet = true; ai.stdout.on('data', (d) => { if (!quiet) process.stdout.write(d) })
process.on('exit', () => ai.kill()); for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(s, () => process.exit(0))
let t = await tenant(); for (let i = 0; i < 15 && !t!.seen; i++) { await rest(1500); t = await tenant() }
say(t!.seen ? '2. The AI on this Mac is connected.' : '2. The AI did not connect. Open the Ollama app and run this again. You can use everything else.')
if (t!.seen && !(t!.ai_test?.ok && t!.ai_test.model === t!.model)) {
  const end = Date.now() + 90_000; say('   Testing it once with an invented note. This can take a minute.')
  if (t!.ai_test) await sys((q) => q(`UPDATE tenants SET ai_test=NULL WHERE id=$1 AND auto_open`, [x.tenant])) // The server repeats a test that did not pass.
  do { await rest(2000); t = await tenant() } while (!t!.ai_test && Date.now() < end)
  say(t!.ai_test?.ok ? `   It passed in ${(t!.ai_test.ms / 1000).toFixed(1)} seconds.` : '   It did not pass. Run this command again to repeat the test.')
}
say(t!.activated_at ? '3. The institution is open.' : '3. The institution is not open yet, because the AI has not passed its test.')
if (only) { await db.close(); process.exit(0) }

const link = `${base}/open#${await sys((q) => newCode(q, x.tenant, `${me!.name.split(' ')[0]}’s computer`, null))},${encodeURIComponent(me!.email)}`; await db.close()
const copied = spawnSync('pbcopy', { input: me!.password }).status === 0; spawnSync('open', [link])
say(`4. Your browser is opening as ${me!.name}.\n\n   Press “Register this computer”.\n   ${copied ? 'Then press Command and V in the password box, and press Sign in.' : 'The password is in .accounts/live.json.'}\n\nKeep this window open: the AI works while it runs. Press Control and C to stop.\n`)
quiet = false; ai.on('exit', () => { say('The AI connection has stopped. Run the command again to restart it.'); process.exit(0) })

/** The owner's own institution. */
async function own(): Promise<never> {
  const db = await openDb(), sys = <T,>(fn: (q: Q) => Promise<T>) => db.tx('educrm_system', {}, fn), file = '.connector/office.json', aiFile = '.connector/office-ai.json'
  let tenant = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')).tenant as string) : ''
  if (tenant && !(await sys((q) => q(`SELECT 1 AS y FROM tenants WHERE id=$1 AND NOT test_mode AND NOT is_sandbox`, [tenant])))[0]) tenant = ''
  if (tenant) {
    const ip = (await (await fetch('https://api.ipify.org', { signal: AbortSignal.timeout(8000) })).text().catch(() => '')).trim()
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) await sys(async (q) => { const [n] = await q(`INSERT INTO networks (tenant_id,label,cidr) SELECT $1,'Owner’s network',$2::inet::cidr WHERE NOT EXISTS (SELECT 1 FROM networks WHERE tenant_id=$1 AND $2::inet <<= cidr) RETURNING id`, [tenant, ip]); if (n) await audit(q, 'educrm_system', { tenant, name: 'Server command', role: 'system', ip }, { action: 'network.changed', detail: { added: 'Owner’s network' } }) })
    const bosses = await sys((q) => q(`SELECT email FROM users WHERE tenant_id=$1 AND role='manager' AND active`, [tenant]))
    spawnSync('open', [`${base}/open#${await sys((q) => newCode(q, tenant, 'Owner’s computer', null))},${encodeURIComponent(bosses.length === 1 ? bosses[0].email : '')}`]); say('Your browser is opening.\n\n   Press “Register this computer”.\n   Then sign in with the password that you chose.')
  } else {
    const code = readable(4), hash = sha256(code); await sys((q) => q(`INSERT INTO setup_codes (code_hash,expires_at) VALUES ($1,now()+interval '2 hours')`, [hash])); spawnSync('open', [`${base}/setup#${code}`])
    say('Your browser is opening an empty EduCRM.\n\n   Fill in your institution, your name, your email and a password you choose.\n   Then press “Create the institution”.\n\nWaiting for you to finish that page.')
    for (let i = 0; i < 2400 && !tenant; i++) { await rest(3000); tenant = (await sys((q) => q(`SELECT tenant_id FROM setup_codes WHERE code_hash=$1`, [hash])))[0]?.tenant_id ?? '' }
    if (!tenant) stop('The page was not finished in two hours. Run this again for a new one.')
    mkdirSync('.connector', { recursive: true }); writeFileSync(file, JSON.stringify({ tenant }), { mode: 0o600 }); await sys((q) => q(`UPDATE tenants SET auto_open=true WHERE id=$1`, [tenant])); say('Your institution is made. You are its owner.')
  }
  const known = existsSync(aiFile) ? JSON.parse(readFileSync(aiFile, 'utf8')) : null, ok = known?.base === base && (await sys((q) => q(`SELECT 1 AS y FROM devices WHERE id=$1 AND tenant_id=$2 AND status='active'`, [known.device, tenant]))).length > 0
  const code = ok ? [] : [base, await sys((q) => newCode(q, tenant, 'AI on this Mac', null, 'connector'))]; await db.close()
  say('Connecting the AI on this Mac. It tests itself once.\n\nKeep this window open: the AI works while it runs. Press Control and C to stop.\n')
  const ai = spawn(process.execPath, ['--import', 'tsx', 'scripts/connector.ts', ...code], { stdio: ['ignore', 'inherit', 'inherit'], env: { PATH: process.env.PATH, HOME: process.env.HOME, EDUCRM_CONNECTOR_FILE: aiFile } })
  process.on('exit', () => ai.kill()); for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(s, () => process.exit(0))
  await new Promise((r) => ai.on('exit', r)); say('The AI connection has stopped. Run the command again to restart it.'); process.exit(0)
}
