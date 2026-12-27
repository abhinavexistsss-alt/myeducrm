/**
 * A real institution with invented students and ten separate accounts: one manager, two team leads and seven counsellors.
 *   npm run accounts -- create           makes it, on this database
 *   npm run accounts -- reset            new passwords for all ten, and every session ends
 *   npm run accounts -- codes [ip]       ten registration codes for ten browsers, valid for 15 minutes. With an address, that network is allowed too.
 * Passwords and codes go to .accounts/, which git ignores and only you can read. They are never printed.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { hashPassword, sha256, token } from '../server/crypto.js'
import { newCode, readable, seedTenant } from '../server/seed.js'
import { openDb } from '../server/start.js'

const [what = '', ip] = process.argv.slice(2), where = process.env.DATABASE_URL ? 'live' : 'local', file = `.accounts/${where}.json`, name = 'Kaveri Test Institute'
type Saved = { institution: string; tenant: string; people: { name: string; role: string; email: string; password: string; code?: string }[]; codes_until?: string }
const save = (x: Saved) => { mkdirSync('.accounts', { recursive: true, mode: 0o700 }); writeFileSync(file, JSON.stringify(x, null, 2), { mode: 0o600 }); chmodSync(file, 0o600) }
const read = (): Saved => { if (!existsSync(file)) { console.error('Create the test office first.'); process.exit(1) } return JSON.parse(readFileSync(file, 'utf8')) }
const db = await openDb()
if (what === 'create') {
  if (existsSync(file)) { console.error(`${file} exists already. Use reset for new passwords.`); process.exit(1) }
  if (where === 'live') { // The live server makes it, so that its own key seals the contacts. This computer's key is a different one.
    const code = readable(4); await db.tx('educrm_system', {}, (q) => q(`INSERT INTO setup_codes (code_hash,expires_at) VALUES ($1,now()+interval '10 minutes')`, [sha256(code)]))
    const r = await fetch('https://educrm-alpha.vercel.app/api/setup/test-institution', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, institution: name }) }), j = (await r.json()) as any; if (!r.ok) { console.error(j.message); process.exit(1) }
    save({ institution: name, ...j }); console.log(`Created ${name} with ${j.people.length} accounts. Sign-in details: ${file}`); await db.close(); process.exit(0)
  }
  const passwords: Record<string, string> = {}, t = await db.tx('educrm_system', {}, (q) => seedTenant(q, { sandbox: false, test: true, name, passwords }))
  save({ institution: name, tenant: t.tenant, people: t.users.map((u: any) => ({ name: u.name, role: u.role, email: u.email, password: passwords[u.email] })) }); console.log(`Created ${name} with ${t.users.length} accounts. Sign-in details: ${file}`)
} else if (what === 'reset') {
  const x = read(); for (const p of x.people) p.password = token(9); const hashed = await Promise.all(x.people.map(async (p) => [p.email, await hashPassword(p.password)]))
  await db.tx('educrm_system', {}, async (q) => { for (const [e, h] of hashed) await q(`UPDATE users SET password_hash=$3, failed_logins=0, locked_until=NULL, active=true WHERE tenant_id=$1 AND email=$2`, [x.tenant, e, h]); await q(`DELETE FROM sessions WHERE tenant_id=$1`, [x.tenant]) }); save(x); console.log(`Ten new passwords are in ${file}. Every session has ended.`)
} else if (what === 'codes') {
  const x = read()
  await db.tx('educrm_system', {}, async (q) => { if (ip) await q(`INSERT INTO networks (tenant_id,label,cidr) SELECT $1,'Test network',$2::inet::cidr WHERE NOT EXISTS (SELECT 1 FROM networks WHERE tenant_id=$1 AND $2::inet <<= cidr)`, [x.tenant, ip]); for (const p of x.people) p.code = await newCode(q, x.tenant, `${p.name.split(' ')[0]}’s computer`, null) })
  x.codes_until = new Date(Date.now() + 15 * 60_000).toISOString(); save(x); console.log(`Ten registration codes are in ${file}. They work once each, for 15 minutes${ip ? `, from ${ip}` : ''}.`)
} else console.log('Use: create, reset or codes [ip]')
await db.close(); process.exit(0)
