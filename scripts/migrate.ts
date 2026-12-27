import { openDb } from '../server/start.js'
const db = await openDb(); await db.migrate(); await db.close()
console.log(process.env.DATABASE_URL ? `Database ready: Postgres at ${new URL(process.env.DATABASE_URL).hostname.split('.').slice(-2).join('.')}` : 'Database ready: the embedded one in .data. Set DATABASE_URL to update another.')
process.exit(0)
