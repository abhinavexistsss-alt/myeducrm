/** Makes one setup code. Whoever has it can open one new institution on this server within 24 hours. Run it only on the server's own terms. */
import { sha256 } from '../server/crypto.js'
import { readable } from '../server/seed.js'
import { openDb } from '../server/start.js'
const db = await openDb(), code = readable(4)
if (!process.env.DATABASE_URL) await db.migrate() // The first code on a new computer comes before the first start.
await db.tx('educrm_system', {}, (q) => q(`INSERT INTO setup_codes (code_hash,expires_at) VALUES ($1,now()+interval '24 hours')`, [sha256(code)]))
await db.close(); console.log(`Setup code, valid for 24 hours and one institution:\n\n  ${code}\n\nOpen /setup on the EduCRM site, from the office network, and enter it there.`); process.exit(0)
