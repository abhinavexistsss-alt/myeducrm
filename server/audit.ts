import { type Q, type DbRole, asRole } from './db.js'
import { hmac, safeEqual, stable } from './crypto.js'

export interface Who { tenant: string; id?: string | null; name: string; role: string; device?: string | null; ip: string }
export interface Entry { action: string; outcome?: 'allowed' | 'blocked'; student?: string | null; detail?: Record<string, unknown> }
const GENESIS = '0'.repeat(64)

const digest = (tenant: string, r: any) => hmac('audit', stable({
  tenant, seq: Number(r.seq), at: new Date(r.at).toISOString(), actor_id: r.actor_id ?? null, actor_name: r.actor_name, actor_role: r.actor_role,
  device_id: r.device_id ?? null, ip: r.ip, action: r.action, outcome: r.outcome, student_id: r.student_id ?? null, detail: r.detail, prev_hash: r.prev_hash,
}))

const seal = (tenant: string, seq: number, hash: string) => hmac('audit-head', `${tenant}:${seq}:${hash}`)

/** Writes in the caller's transaction, so if the entry cannot be written the data is not returned either. */
export async function audit(q: Q, from: DbRole, who: Who, e: Entry) {
  await asRole(q, 'educrm_system', from, async () => {
    await q(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`audit:${who.tenant}`])
    const [last] = await q(`SELECT seq, hash FROM audit_log WHERE tenant_id=$1 ORDER BY seq DESC LIMIT 1`, [who.tenant])
    // Counting on from the sealed head leaves a permanent gap if the newest entries were ever deleted.
    const [top] = await q(`SELECT seq FROM audit_heads WHERE tenant_id=$1`, [who.tenant])
    const r = {
      seq: Math.max(Number(last?.seq ?? 0), Number(top?.seq ?? 0)) + 1, at: new Date().toISOString(), actor_id: who.id ?? null, actor_name: who.name, actor_role: who.role,
      device_id: who.device ?? null, ip: who.ip, action: e.action, outcome: e.outcome ?? 'allowed', student_id: e.student ?? null,
      detail: JSON.parse(JSON.stringify(e.detail ?? {})), prev_hash: last?.hash ?? GENESIS,
    }
    const hash = digest(who.tenant, r)
    await q(
      `INSERT INTO audit_log (tenant_id,seq,at,actor_id,actor_name,actor_role,device_id,ip,action,outcome,student_id,detail,prev_hash,hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [who.tenant, r.seq, r.at, r.actor_id, r.actor_name, r.actor_role, r.device_id, r.ip, r.action, r.outcome, r.student_id, JSON.stringify(r.detail), r.prev_hash, hash],
    )
    await q(`INSERT INTO audit_heads (tenant_id,seq,mac) VALUES ($1,$2,$3) ON CONFLICT (tenant_id) DO UPDATE SET seq=excluded.seq, mac=excluded.mac`, [who.tenant, r.seq, seal(who.tenant, r.seq, hash)])
  })
}

export async function verifyChain(q: Q, tenant: string) {
  const rows = await q(`SELECT * FROM audit_log WHERE tenant_id=$1 ORDER BY seq`, [tenant])
  const [top] = await q(`SELECT seq, mac FROM audit_heads WHERE tenant_id=$1`, [tenant])
  let prev = GENESIS
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]
    if (Number(r.seq) !== i + 1 || r.prev_hash !== prev || !safeEqual(digest(tenant, r), r.hash)) return { ok: false, entries: rows.length, brokenAt: Number(r.seq), head: prev }
    prev = r.hash
  }
  if (!top || Number(top.seq) !== rows.length || !safeEqual(top.mac, seal(tenant, rows.length, prev))) return { ok: false, entries: rows.length, brokenAt: rows.length + 1, head: prev }
  return { ok: true, entries: rows.length, brokenAt: null, head: prev }
}
