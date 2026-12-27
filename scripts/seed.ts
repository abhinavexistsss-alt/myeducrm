/** Creates one institution with invented students, staff passwords and a registration code for its first device. Usage: npm run seed -- "Office network" 192.168.1.0/24 */
import { audit } from '../server/audit.js'
import { newCode, seedTenant } from '../server/seed.js'
import { openDb } from '../server/start.js'
const [label = 'This computer', cidr = '127.0.0.1/32'] = process.argv.slice(2), db = await openDb(), passwords: Record<string, string> = {}
await db.migrate()
const code = await db.tx('educrm_system', {}, async (q) => {
  const s = await seedTenant(q, { sandbox: false, passwords })
  await q(`INSERT INTO networks (tenant_id,label,cidr) VALUES ($1,$2,$3)`, [s.tenant, label, cidr])
  await audit(q, 'educrm_system', { tenant: s.tenant, name: 'Setup', role: 'system', ip: '127.0.0.1' }, { action: 'network.changed', detail: { added: label } })
  return newCode(q, s.tenant, 'First office device', null)
})
await db.close()
console.log(`\nRegistration code (once, 15 minutes, only from ${cidr}): ${code}\n\nSign-in details, shown only now:`); console.table(passwords)
