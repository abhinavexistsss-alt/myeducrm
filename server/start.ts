import { embedded, postgres, type Db } from './db.js'
import { setMasterKey } from './crypto.js'

export async function openDb(): Promise<Db> {
  const key = process.env.EDUCRM_MASTER_KEY
  if (!key) throw new Error('Set EDUCRM_MASTER_KEY. See .env.example.')
  setMasterKey(key)
  return process.env.DATABASE_URL ? postgres(process.env.DATABASE_URL) : embedded(process.env.EDUCRM_DATA_DIR ?? '.data')
}
