import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

export type Row = Record<string, any>
export type Q = <T = Row>(sql: string, params?: unknown[]) => Promise<T[]>
export type DbRole = 'educrm_app' | 'educrm_gateway' | 'educrm_system'
export interface Scope { tenant?: string; user?: string; team?: string | null; role?: string }
export interface Db {
  /** Runs fn in one transaction under a restricted database role. */
  tx<T>(role: DbRole, scope: Scope, fn: (q: Q) => Promise<T>): Promise<T>
  /** Runs as the schema owner. Only migrations, tests and expiry of demo workspaces use this. */
  owner<T>(fn: (q: Q) => Promise<T>): Promise<T>
  migrate(): Promise<void>
  close(): Promise<void>
}

const schemaPath = () => path.join(path.dirname(fileURLToPath(import.meta.url)), 'schema.sql')

async function begin(q: Q, role: DbRole, s: Scope) {
  await q(
    `SELECT set_config('app.tenant',$1,true), set_config('app.user',$2,true), set_config('app.team',$3,true), set_config('app.role',$4,true), set_config('role',$5,true)`,
    [s.tenant ?? '', s.user ?? '', s.team ?? '', s.role ?? '', role],
  )
}
/** Switches database role for one step of a transaction, then switches back. */
export async function asRole<T>(q: Q, role: DbRole, back: DbRole, fn: () => Promise<T>): Promise<T> {
  await q(`SELECT set_config('role',$1,true)`, [role])
  const out = await fn()
  await q(`SELECT set_config('role',$1,true)`, [back])
  return out
}

export async function postgres(url: string): Promise<Db> {
  const { default: pg } = await import('pg')
  const pool = new pg.Pool({ connectionString: url.replace(/sslmode=(require|prefer|verify-ca)/, 'sslmode=verify-full'), max: process.env.VERCEL ? 2 : 10, idleTimeoutMillis: 10_000 }) // Vercel runs many small copies of the server. More connections in each would fill a small database's memory.
  pool.on('error', () => console.error('database connection dropped'))
  /** A full database refuses new work before anything has run, so it is safe to wait a moment and ask again. */
  const open = async (setup: ((q: Q) => Promise<void>) | null) => {
    for (let n = 1; ; n++) {
      let c: import('pg').PoolClient | undefined
      try {
        c = await pool.connect(); const x = c, q: Q = async (sql, params) => (await x.query(sql, params as any[])).rows as any
        await c.query('BEGIN'); if (setup) await setup(q)
        return { c, q }
      } catch (e) {
        c?.release(true)
        if (n > 4 || !['08P01', '53200', '53300', '57P01'].includes((e as { code?: string }).code ?? '')) throw e
        await new Promise((r) => setTimeout(r, 200 * n + Math.random() * 200))
      }
    }
  }
  const run = async <T>(setup: ((q: Q) => Promise<void>) | null, fn: (q: Q) => Promise<T>) => {
    const { c, q } = await open(setup)
    try {
      const out = await fn(q)
      await c.query('COMMIT')
      return out
    } catch (e) {
      await c.query('ROLLBACK').catch(() => {})
      throw e
    } finally { c.release() }
  }
  return {
    tx: (role, scope, fn) => run((q) => begin(q, role, scope), fn),
    owner: (fn) => run(null, fn),
    migrate: async () => { await pool.query(readFileSync(schemaPath(), 'utf8')) },
    close: () => pool.end(),
  }
}

export async function embedded(dir?: string): Promise<Db> {
  // Node 24 can crash while it frees WebAssembly code ("Check failed: end > addr"). The embedded database needs very little, so it is simply kept.
  ;(await import('node:v8')).setFlagsFromString('--no-wasm-code-gc')
  const { PGlite } = await import('@electric-sql/pglite')
  const lite = dir ? new PGlite(dir) : new PGlite()
  await lite.waitReady
  const run = <T>(setup: ((q: Q) => Promise<void>) | null, fn: (q: Q) => Promise<T>) =>
    lite.transaction(async (t) => {
      const q: Q = async (sql, params) => (await t.query(sql, params as any[])).rows as any
      if (setup) await setup(q)
      return fn(q)
    }) as Promise<T>
  return {
    tx: (role, scope, fn) => run((q) => begin(q, role, scope), fn),
    owner: (fn) => run(null, fn),
    migrate: async () => { await lite.exec(readFileSync(schemaPath(), 'utf8')) },
    close: () => lite.close(),
  }
}
