/** The manager's channel page, the provider webhooks, the mailbox connection, and the application form. Credentials never leave the server. */
import { z } from 'zod'
import { audit } from './audit.js'
import { hmac, open, safeEqual, seal, sha256, token } from './crypto.js'
import type { Q, Row } from './db.js'
import { hookToken, hookUrl, keysOf, lines, ownsProviders, report, STATE_NAME, undelivered, type State } from './deliver.js'
import { applied, hookSigned, ingest } from './gateway.js'
import { Blocked, text, type C, type Shared } from './http.js'
import { byId, CHOICES, chosen, exotelCall, exotelSms, gateMessage, gmailInbox, gmailProfile, gmailToken, GMAIL_SCOPES, googleToken, mailInbox, missing, PROVIDERS, ProviderError, withKeys, type Envelope, type Outgoing, type Status } from './providers.js'
import { maskEmail, maskPhone, normaliseEmail, normalisePhone } from './privacy.js'

const KEYS = ['email', 'whatsapp', 'call', 'sms', 'video'] as const
type Key = (typeof KEYS)[number]
const key = (c: C): Key => { const k = z.enum(KEYS).safeParse(c.req.param('key')); if (!k.success) throw new Blocked(404, 'not_found', 'No such channel.'); return k.data }
/** When a test counts as passed. Where the service reports delivery, its report is needed: being accepted is not enough. */
const passes = (k: string, s: Status) => (k === 'email' || k === 'video' ? s === 'accepted' : ['sent', 'delivered', 'read'].includes(s))
const channelOf = (provider: string) => KEYS.find((k) => CHOICES[k].some((p) => p.name === provider))
const put = (q: Q, tenant: string, k: string, set: Row) => {
  const cols = Object.keys(set), vals = Object.values(set)
  return q(`INSERT INTO integrations (tenant_id,provider${cols.map((x) => `,${x}`).join('')}) VALUES ($1,$2${cols.map((_, i) => `,$${i + 3}`).join('')}) ON CONFLICT (tenant_id,provider) DO UPDATE SET ${cols.map((x) => `${x}=excluded.${x}`).join(',')} RETURNING *`, [tenant, k, ...vals])
}
/** Records what the service said about one of our own messages. A test message has no student. System role. */
async function heard(q: Q, d: Row, status: Status, by: string, x: Parameters<typeof report>[4] = {}) {
  const n = await report(q, d.id, status, by, x), k = channelOf(d.provider)
  if (!n?.fresh) return false
  if (!d.student_id) { if (k && passes(k, status)) { await put(q, d.tenant_id, k, { tested_at: new Date() }); await q(`UPDATE integrations SET live=true WHERE tenant_id=$1 AND provider=$2 AND via IS NOT NULL`, [d.tenant_id, k]) } return true } // A channel connected inside EduCRM opens for counsellors when its test passes.
  if (status === 'failed') await undelivered(q, d, n.error ?? 'The service gave no reason.')
  return true
}

let lastMail = new Map<string, number>()
/** Reads new mail at most once a minute while somebody has EduCRM open. Only mail from a student, or in a thread with a student, is kept. */
export async function syncMail(k: Shared, tenant: string, now = false): Promise<{ read: number; kept: number } | null> {
  if (!now && Date.now() - (lastMail.get(tenant) ?? 0) < 60_000) return null
  lastMail.set(tenant, Date.now()); if (lastMail.size > 5000) lastMail = new Map()
  const [row] = await k.db.tx('educrm_system', {}, (q) => q(`UPDATE integrations i SET synced_at=now() FROM tenants t WHERE t.id=i.tenant_id AND i.tenant_id=$1 AND i.provider='email' AND (i.secret IS NOT NULL OR i.keys IS NOT NULL) AND i.live AND NOT t.is_sandbox AND NOT t.test_mode AND ($2 OR i.synced_at IS NULL OR i.synced_at<now()-interval '55 seconds') RETURNING i.*`, [tenant, now]))
  if (row?.keys) return syncBox(k, tenant, row, now)
  if (!row || missing(PROVIDERS.email()).length) return null
  try {
    const seen = new Set<string>(row.settings.seen ?? []), mails = await gmailInbox(await gmailToken(open(row.secret, `${tenant}:email`)), (id) => seen.has(id))
    const kept = await k.db.tx('educrm_system', {}, async (q) => {
      let n = 0
      for (const m of mails) {
        const [d] = m.thread ? await q(`SELECT * FROM deliveries WHERE tenant_id=$1 AND provider='Gmail' AND thread=$2 ORDER BY at DESC LIMIT 1`, [tenant, m.thread]) : []
        if (m.bounce) { if (d) { await heard(q, d, 'failed', 'Gmail', { error: 'The student’s mail service refused it. Check the address with the student.' }); n++ } continue }
        const [s] = await q(`SELECT student_id FROM student_contacts WHERE tenant_id=$1 AND kind='email' AND blind_index=$2`, [tenant, hmac('index', `${tenant}:email:${normaliseEmail(m.from) ?? ''}`)])
        // A thread alone is not proof: anyone who was copied in could answer. The sender's address must be this student's.
        if (!s || !m.text) continue
        await ingest(q, tenant, { channel: 'email', body: m.text.slice(0, 4000), mode: 'live', externalId: m.id, meta: { ...(m.messageId ? { mid: m.messageId.slice(0, 200) } : {}), ...(d?.student_id === s.student_id ? { replies: d!.interaction_id } : {}) }, from: { studentId: s.student_id } }, { tenant, name: 'Gmail', role: 'system', ip: '0.0.0.0' }); n++
      }
      await put(q, tenant, 'email', { settings: JSON.stringify({ ...row.settings, seen: [...seen, ...mails.map((m) => m.id)].slice(-200) }), ...(n ? { last_in: new Date() } : {}), health_ok: true, health_at: new Date(), error: null })
      return n
    })
    return { read: mails.length, kept }
  } catch (e) {
    if (!(e instanceof ProviderError)) throw e
    await k.db.tx('educrm_system', {}, (q) => put(q, tenant, 'email', { health_ok: false, health_at: new Date(), error: e.message })); if (now) throw e; return null
  }
}

/** The same for a mailbox with an app password. Only mail from a student, a returned message or, if the manager wants it, a new enquiry is opened at all. */
async function syncBox(k: Shared, tenant: string, row: Row, now: boolean) {
  const seen = new Set<string>(row.settings.seen ?? []), who = { tenant, name: 'Mailbox', role: 'system', ip: '0.0.0.0' }, day = Date.now() - 3 * 86400_000, from = new Map<string, string | null>(), sent = new Map<string, Row>()
  try {
    const want = (xs: Envelope[]) => k.db.tx('educrm_system', {}, async (q) => {
      const keep = new Set<string>(), staff = new Set((await q(`SELECT lower(email) AS e FROM users WHERE tenant_id=$1`, [tenant])).map((x) => x.e))
      for (const m of xs) {
        const at = normaliseEmail(m.from), [s] = at ? await q(`SELECT student_id FROM student_contacts WHERE tenant_id=$1 AND kind='email' AND blind_index=$2`, [tenant, hmac('index', `${tenant}:email:${at}`)]) : []
        const [d] = m.refs.length ? await q(`SELECT * FROM deliveries WHERE tenant_id=$1 AND provider='Mailbox' AND refs && $2::text[] ORDER BY at DESC LIMIT 1`, [tenant, m.refs]) : []
        if (d) sent.set(m.id, d); from.set(m.id, s?.student_id ?? null)
        if (m.bounce ? !!d : s ? true : row.settings.enquiries && at && !m.bulk && !staff.has(at)) keep.add(m.id)
      }
      return keep
    })
    const { looked, mails } = await withKeys(keysOf(tenant, 'email', row), () => mailInbox((id) => seen.has(id), new Date(Math.max(day, +new Date(row.settings.since ?? 0))), want))
    const kept = await k.db.tx('educrm_system', {}, async (q) => {
      let n = 0
      for (const m of mails) {
        const d = sent.get(m.id), student = from.get(m.id)
        if (m.bounce) { if (d) { await heard(q, d, 'failed', 'Mailbox', { error: 'The student’s mail service refused it. Check the address with the student.' }); n++ } continue }
        const body = student ? m.text : [m.subject, m.text].filter(Boolean).join('\n'); if (!body) continue
        await ingest(q, tenant, { channel: 'email', body: body.slice(0, 4000), mode: 'live', externalId: m.id, meta: { ...(m.messageId ? { mid: m.messageId.slice(0, 200) } : {}), ...(d && d.student_id === student ? { replies: d.interaction_id } : {}) }, from: student ? { studentId: student } : { email: m.from, name: m.name || undefined }, source: 'email' }, who); n++
      }
      const [r] = await q(`SELECT settings FROM integrations WHERE tenant_id=$1 AND provider='email' FOR UPDATE`, [tenant])
      await put(q, tenant, 'email', { settings: JSON.stringify({ ...r.settings, seen: [...seen, ...looked].slice(-400) }), ...(n ? { last_in: new Date() } : {}), health_ok: true, health_at: new Date(), error: null }); return n
    })
    return { read: looked.length, kept }
  } catch (e) {
    if (!(e instanceof ProviderError)) throw e
    await k.db.tx('educrm_system', {}, (q) => put(q, tenant, 'email', { health_ok: false, health_at: new Date(), error: e.message })); if (now) throw e; return null
  }
}
/** Sends one email that is not about a student, such as an invitation to a colleague. */
export async function mailOut(k: Shared, tenant: string, to: string, subject: string, text: string) {
  const [row] = await k.db.tx('educrm_system', {}, (q) => q(`SELECT * FROM integrations WHERE tenant_id=$1 AND provider='email' AND live AND health_ok IS NOT FALSE`, [tenant]))
  if (!row) throw new Blocked(409, 'gateway', 'Connect and test the email channel first. Until then, give the link to them yourself.')
  const p = chosen('email', row)
  try { await withKeys(keysOf(tenant, 'email', row), () => p.send({ id: crypto.randomUUID(), to, name: '', subject, text, free: true, settings: {}, secret: row.secret ? open(row.secret, `${tenant}:email`) : null, account: row.account, hook: '' })) } catch (e) { if (e instanceof ProviderError) throw new Blocked(409, 'gateway', e.message); throw e }
}
/** What proves a Meta report for one institution: its own app secret and number, or the ones on the server. System role. */
export async function metaKeys(q: Q, intake: string | undefined) {
  const [r] = intake ? await q(`SELECT i.*, t.id AS tid FROM tenants t JOIN integrations i ON i.tenant_id=t.id AND i.provider='whatsapp' WHERE t.intake_key=$1 AND i.via='meta' AND i.keys IS NOT NULL AND NOT t.is_sandbox AND NOT t.test_mode`, [intake.slice(0, 40)]) : [], own = r && keysOf(r.tid, 'whatsapp', r)
  return own ? { own: true, secret: own.WHATSAPP_APP_SECRET, number: own.WHATSAPP_PHONE_NUMBER_ID, verify: metaVerify(r.tid, r) } : { own: false, secret: process.env.WHATSAPP_APP_SECRET, number: process.env.WHATSAPP_PHONE_NUMBER_ID, verify: process.env.WHATSAPP_VERIFY_TOKEN }
}
const metaVerify = (tenant: string, row?: Row | null) => hookToken(tenant, 'whatsapp', row?.settings?.n ?? 0).slice(0, 24)
const leadPath = (tenant: string, intake: string, n = 0) => `/api/hooks/leads/${intake}/${hookToken(tenant, 'leads', n)}`

export function channelRoutes(k: Shared) {
  const { app, route, system, body, limit, db } = k
  const real = (c: C) => { const u = c.get('user'); if (u.pretend && !u.sandbox) throw new Blocked(409, 'practice', 'The students here are invented, so no real service is connected.'); return u }
  const rowOf = (c: C, tenant: string, ch: string) => system(c, async (q) => (await q(`SELECT * FROM integrations WHERE tenant_id=$1 AND provider=$2`, [tenant, ch]))[0] as Row | undefined)
  /** An institution may always use its own keys. The server's own keys belong to one institution. */
  const mine = async (c: C, ch?: string) => { const u = real(c); if (u.sandbox || ch && (await rowOf(c, u.tenant_id, ch))?.via) return u; if (!(await system(c, (q) => ownsProviders(q, u.tenant_id)))) throw new Blocked(403, 'institution', 'The credentials on this server belong to another institution. Set EDUCRM_INSTITUTION on the server.', { action: 'access.role', detail: { route: 'channels' } }); return u }

  route('GET /channels', async (c) => { const u = c.get('user'); return c.json(await system(c, async (q) => {
    const rows = await q(`SELECT * FROM integrations WHERE tenant_id=$1`, [u.tenant_id]), at = await lines(q, u.tenant_id, u.pretend), own = u.pretend ? false : await ownsProviders(q, u.tenant_id)
    const n = await q(`SELECT provider, status, count(*)::int AS n FROM deliveries WHERE tenant_id=$1 AND at>now()-interval '7 days' GROUP BY 1,2`, [u.tenant_id])
    const recent = await q(`SELECT DISTINCT ON (provider) provider,status,error,sent_to,refs[1] AS ref,account,history,updated_at FROM deliveries WHERE tenant_id=$1 AND student_id IS NULL ORDER BY provider, at DESC`, [u.tenant_id])
    const traffic = await q(`SELECT channel, max(at) FILTER (WHERE direction='in') AS last_in, max(at) FILTER (WHERE direction='out') AS last_out FROM interactions WHERE tenant_id=$1 AND mode=$2 GROUP BY 1`, [u.tenant_id, u.pretend ? 'simulated' : 'live'])
    const base = (ch: string) => { const l = at.find((x) => x.channel === ch)!, t = traffic.find((x) => x.channel === ch); return { key: ch, state: l.state as State, label: STATE_NAME[l.state], why: l.why, last_in: t?.last_in ?? null, last_out: t?.last_out ?? null } }
    return { pretend: u.pretend, own, taken: !own && KEYS.some((ch) => missing(PROVIDERS[ch]()).length === 0), institution: u.tenant_id, address: !!process.env.PUBLIC_URL, channels: [
      ...KEYS.map((ch) => { const r = rows.find((x) => x.provider === ch), p = chosen(ch, r), mineToo = !!r?.via && (p.id !== 'gmail' || !missing(p).length), { seen: _s, since: _t, ...settings } = r?.settings ?? {}, set = mineToo || (own && !missing(p).length && (p.id !== 'gmail' || !!r?.secret)); return { via: set ? p.id : null, choices: CHOICES[ch].filter((x) => !u.sandbox || x.id !== 'gmail').map((x) => ({ id: x.id, name: x.name, asks: x.asks, onServer: x.id === 'gmail', off: x.id === 'gmail' && (missing(x).length > 0 || !own) })), verify: r?.via === 'meta' ? metaVerify(u.tenant_id, r) : null, ...base(ch), provider: p.name, needs: p.env.map((name) => ({ name, set: mineToo || (own && !missing(p).includes(name)) })), account: r?.account ?? (own ? p.account() : null), confirms: p.confirms, hook: set ? hookUrl(u.tenant_id, u.intake, ch, r) : null, hooks: !!p.hook, checked: r?.health_at ?? null, ok: r?.health_ok ?? null, error: r?.error ?? null, tested: r?.tested_at ?? null, webhook: r?.webhook_at ?? null, synced: r?.synced_at ?? null, live: !!r?.live, connected: !!r?.secret, settings, week: Object.fromEntries(n.filter((x) => x.provider === (u.pretend ? '' : p.name)).map((x) => [x.status, x.n])), test: recent.find((x) => x.provider === p.name) ?? null } }),
      { ...base('webchat'), provider: 'EduCRM web chat', link: `/chat/${u.intake}`, open: u.open }, { ...base('walkin'), provider: 'Front desk form' },
    ], form: { path: `/api/hooks/application/${u.intake}`, secret: u.pretend ? null : hmac('form', u.tenant_id) }, leads: u.pretend && !u.sandbox ? null : { path: leadPath(u.tenant_id, u.intake, rows.find((x) => x.provider === 'leads')?.settings?.n), last: rows.find((x) => x.provider === 'leads')?.webhook_at ?? null } }
  })) })
  /** Connects a service with the institution's own keys. They are tried first, then sealed. No page and no record ever shows them again. */
  route('POST /channels/:key/keys', async (c) => {
    const u = real(c), ch = key(c), b = z.strictObject({ via: z.string().max(30), keys: z.record(z.string().max(40), z.string().trim().max(1200)) }).parse(body(c)), p = byId(ch, b.via); await limit(`check:${u.tenant_id}`, 20, 600)
    if (!p || p.id === 'gmail') throw new Blocked(400, 'invalid', 'Choose one of the services in the list.')
    if (u.sandbox) { // Nothing typed here is kept, and no service is asked.
      const account = ch === 'email' ? 'admissions@practice.example' : 'Practice account', old = await rowOf(c, u.tenant_id, ch)
      return c.json(await system(c, async (q, log) => { await put(q, u.tenant_id, ch, { via: p.id, keys: null, secret: null, account, health_ok: true, health_at: new Date(), error: null, tested_at: null, webhook_at: null, live: false, settings: JSON.stringify({ n: (old?.settings?.n ?? 0) + 1, ...(p.id === 'meta' ? { template: 'hello_world' } : {}) }) }); await log({ action: 'channel.changed', detail: { connected: p.name, simulated: true } }); return { ok: true, account, simulated: true } }))
    }
    const clean: Record<string, string> = {}
    for (const a of p.asks) { const v = b.keys[a.key] || (a.choices ? a.choices[0][0] : ''); if (!v && !a.optional) throw new Blocked(400, 'missing', `Fill in “${a.label}”.`); if (a.choices && !a.choices.some(([x]) => x === v)) throw new Blocked(400, 'invalid', `Choose “${a.label}” from the list.`); if (v) clean[a.key] = v }
    if (ch === 'email' && !normaliseEmail(clean.MAIL_USER)) throw new Blocked(400, 'email', 'Enter the complete email address of the mailbox.')
    const old = await rowOf(c, u.tenant_id, ch), site = process.env.PUBLIC_URL, row = { via: p.id, settings: { n: (old?.settings?.n ?? 0) + (old?.via ? 1 : 0) } }; let account: string | null
    if (p.hook && !site) throw new Blocked(409, 'not_configured', 'This server does not know its own web address yet. Whoever runs it must set PUBLIC_URL.')
    try { account = await withKeys(clean, async () => { const r = await p.check({}, null); await p.ready?.(hookUrl(u.tenant_id, u.intake, ch, row)!); return r.account ?? null }) } catch (e) { if (e instanceof ProviderError) throw new Blocked(409, 'gateway', e.message); throw e }
    await system(c, async (q, log) => { await put(q, u.tenant_id, ch, { via: p.id, keys: seal(JSON.stringify(clean), `${u.tenant_id}:${ch}:keys`), secret: null, account, health_ok: true, health_at: new Date(), error: null, tested_at: null, webhook_at: null, live: false, settings: JSON.stringify({ ...row.settings, since: new Date().toISOString(), ...(p.id === 'meta' ? { template: 'hello_world' } : {}) }) }); await log({ action: 'channel.changed', detail: { connected: p.name, account: ch === 'email' && account ? maskEmail(account) : null } }) })
    return c.json({ ok: true, account })
  })
  route('DELETE /channels/:key', async (c) => { const u = real(c), ch = key(c); return c.json(await system(c, async (q, log) => { const [r] = await q(`SELECT * FROM integrations WHERE tenant_id=$1 AND provider=$2`, [u.tenant_id, ch]); await put(q, u.tenant_id, ch, { via: null, keys: null, secret: null, account: null, health_ok: null, health_at: null, error: null, tested_at: null, webhook_at: null, live: false, settings: JSON.stringify({ n: (r?.settings?.n ?? 0) + 1 }) }); await log({ action: 'channel.changed', detail: { disconnected: chosen(ch, r).name } }); return { ok: true } })) })
  /** A new address for student sources. The old one stops working at once. */
  route('POST /channels/leads/address', async (c) => { const u = real(c); return c.json(await system(c, async (q, log) => { const [r] = await q(`SELECT settings FROM integrations WHERE tenant_id=$1 AND provider='leads'`, [u.tenant_id]), n = (r?.settings?.n ?? 0) + 1; await put(q, u.tenant_id, 'leads', { settings: JSON.stringify({ n }) }); await log({ action: 'channel.changed', detail: { new_address: 'student sources' } }); return { path: leadPath(u.tenant_id, u.intake, n) } })) })
  route('POST /channels/:key/check', async (c) => {
    const ch = key(c), u = await mine(c, ch), r = await rowOf(c, u.tenant_id, ch), p = chosen(ch, r), own = keysOf(u.tenant_id, ch, r), gone = own ? [] : missing(p); await limit(`check:${u.tenant_id}`, 20, 600)
    if (u.sandbox) return c.json(await system(c, async (q, log) => { await put(q, u.tenant_id, ch, { health_ok: true, health_at: new Date(), error: null }); await log({ action: 'channel.changed', detail: { checked: p.name, ok: true, simulated: true } }); return { ok: true, account: r?.account ?? null, error: null, simulated: true } }))
    if (gone.length) throw new Blocked(409, 'not_configured', `${p.name} still needs these settings on the server: ${gone.join(', ')}.`)
    let ok = true, account: string | null = r?.account ?? null, error: string | null = null
    try { account = (await withKeys(own, () => p.check(r ?? {}, r?.secret ? open(r.secret, `${u.tenant_id}:${ch}`) : null))).account ?? account } catch (e) { if (!(e instanceof ProviderError)) throw e; ok = false; error = e.message }
    await system(c, async (q, log) => { await put(q, u.tenant_id, ch, { health_ok: ok, health_at: new Date(), error, account }); await log({ action: 'channel.changed', detail: { checked: p.name, ok } }) })
    return c.json({ ok, account, error })
  })
  route('POST /channels/:key/settings', async (c) => {
    const ch = key(c), u = await mine(c, ch), p = chosen(ch, await rowOf(c, u.tenant_id, ch)), word = z.string().trim().max(120).regex(/^[\w .-]*$/)
    const { live, new_address, ...b } = z.strictObject({ template: word.optional(), language: word.optional(), name_field: word.optional(), text_field: word.optional(), enquiries: z.boolean().optional(), live: z.boolean().optional(), new_address: z.literal(true).optional() }).parse(body(c))
    return c.json(await system(c, async (q, log) => {
      const [r] = await q(`SELECT * FROM integrations WHERE tenant_id=$1 AND provider=$2 FOR UPDATE`, [u.tenant_id, ch])
      if (live && (!r?.tested_at || r.health_ok === false)) throw new Blocked(409, 'untested', `Send one test first. ${p.name} goes live only after a test has passed.`)
      await put(q, u.tenant_id, ch, { settings: JSON.stringify({ ...r?.settings, ...b, ...(new_address ? { n: (r?.settings?.n ?? 0) + 1 } : {}) }), ...(live === undefined ? {} : { live }) })
      await log({ action: 'channel.changed', detail: { channel: p.name, ...(live === undefined ? {} : { live }), ...(new_address ? { new_address } : {}), fields: Object.keys(b) } }); return { ok: true }
    }))
  })
  /** One test message. The first call only shows exactly what would be sent. Nothing goes out until the manager confirms that. */
  route('POST /channels/:key/test', async (c) => {
    const ch = key(c), u = await mine(c, ch), r = await rowOf(c, u.tenant_id, ch), p = chosen(ch, r), own = keysOf(u.tenant_id, ch, r), b = z.strictObject({ to: z.string().trim().max(120).default(''), from: z.string().trim().max(20).default(''), confirm: z.literal(true).optional() }).parse(body(c))
    if (!u.sandbox && !own && missing(p).length) throw new Blocked(409, 'not_configured', `${p.name} still needs settings on the server.`)
    if (!r?.health_ok) throw new Blocked(409, 'unchecked', 'Check the connection first.')
    const to = ch === 'video' ? '' : ch === 'email' ? normaliseEmail(b.to) : normalisePhone(b.to), agent = ch === 'call' ? normalisePhone(b.from) : null
    if (to === null) throw new Blocked(400, 'recipient', ch === 'email' ? 'Enter a complete email address.' : 'Enter a 10-digit mobile number.')
    if (ch === 'call' && !agent) throw new Blocked(400, 'recipient', 'Enter the number that should ring first.')
    if (ch === 'whatsapp' && !r.settings.template) throw new Blocked(400, 'template', 'Name the approved template first.')
    const words = ch === 'call' ? 'A phone call. The first number rings, then the second.' : ch === 'video' ? `One ${p.name} room. Nobody is invited.` : `This is a test message from ${u.institution}. No reply is needed.`
    const plan = { provider: p.name, account: r.account ?? p.account(), to: to || 'Nobody', from: agent, template: ch === 'whatsapp' ? r.settings.template : null, subject: ch === 'email' ? `Test from ${u.institution}` : null, content: words, cost: ch === 'email' || ch === 'video' ? null : p.id === 'android' ? 'The SIM in the office phone sends it, at that SIM’s own SMS price.' : `${p.name} may charge your account for this.` }
    if (!b.confirm) return c.json({ plan })
    await limit(`channeltest:${u.tenant_id}`, 5, 3600)
    const shown = !to ? 'nobody' : ch === 'email' ? maskEmail(to) : maskPhone(to)
    if (u.sandbox) return c.json(await system(c, async (q, log) => { // The last step before a provider is missing on purpose: nothing leaves EduCRM.
      await q(`INSERT INTO deliveries (tenant_id,actor_id,provider,account,sent_to,status,history) VALUES ($1,$2,$3,$4,$5,'simulated',jsonb_build_array(jsonb_build_object('status','simulated','at',now(),'by','EduCRM')))`, [u.tenant_id, u.id, p.name, plan.account, shown])
      await put(q, u.tenant_id, ch, { tested_at: new Date(), last_out: new Date() }); await log({ action: 'channel.changed', detail: { test: p.name, to: shown, simulated: true } })
      return { status: 'simulated', ref: null, error: null, next: 'The demo test passed. Nothing left EduCRM. In your own institution, this message really arrives.', to: shown, provider: p.name, account: plan.account, passed: true } }))
    const id = await system(c, async (q, log) => { const [d] = await q(`INSERT INTO deliveries (tenant_id,actor_id,provider,account,sent_to,status,history) VALUES ($1,$2,$3,$4,$5,'queued',jsonb_build_array(jsonb_build_object('status','queued','at',now(),'by','EduCRM'))) RETURNING id`, [u.tenant_id, u.id, p.name, plan.account, shown]); await log({ action: 'channel.changed', detail: { test: p.name, to: shown } }); return d.id as string })
    const out: Outgoing = { id, to, name: u.name.split(' ')[0], text: words, subject: plan.subject ?? undefined, free: false, agent, settings: { ...r.settings, test: true }, secret: r.secret ? open(r.secret, `${u.tenant_id}:${ch}`) : null, account: r.account, hook: hookUrl(u.tenant_id, u.intake, ch, r) ?? '' }
    let status: Status = 'failed', error: string | null = null, ref: string | null = null, next = 'Nothing was sent. Fix the reason above, then test again.'
    try { const x = await withKeys(own, () => p.send(out)); status = x.status; ref = x.refs[0] ?? null; next = passes(ch, status) ? x.next : `${x.next} The test passes when that report arrives.` } catch (e) { const known = e instanceof ProviderError; if (!known) console.error('channel test', (e as Error).name); error = known ? e.message : 'EduCRM had a fault while sending, so it is not known whether this went out.'; if (!known || e.unsure) { status = 'unsure'; next = 'Check the provider before you test again.' } }
    await system(c, async (q) => { const [d] = await q(`SELECT * FROM deliveries WHERE id=$1`, [id]); await heard(q, d, status, p.name, { error, refs: ref ? [ref] : [] }); await put(q, u.tenant_id, ch, { last_out: new Date(), ...(error ? { error } : {}) }) })
    return c.json({ status, ref, error, next, to: shown, provider: p.name, account: plan.account, passed: passes(ch, status) })
  })

  // ---------- The institution's mailbox ----------
  const site = () => { const s = (process.env.PUBLIC_URL ?? '').replace(/\/+$/, ''); if (!/^https:\/\//.test(s) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(s)) throw new Blocked(409, 'not_configured', 'PUBLIC_URL on the server must be this site’s own https address.'); return s }
  route('POST /channels/gmail/connect', async (c) => {
    const u = await mine(c), p = PROVIDERS.email(); if (u.sandbox) throw new Blocked(409, 'practice', 'Use “Connect” in the practice office.'); if (missing(p).length) throw new Blocked(409, 'not_configured', `Gmail still needs these settings on the server: ${missing(p).join(', ')}.`)
    const nonce = token(24), state = Buffer.from(seal(JSON.stringify({ t: u.tenant_id, u: u.id, n: nonce, at: Date.now() }), 'google-oauth')).toString('base64url')
    await system(c, async (q, log) => { await put(q, u.tenant_id, 'email', { state_hash: sha256(nonce) }); await log({ action: 'channel.changed', detail: { connecting: 'Gmail' } }) })
    return c.json({ url: `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID!, redirect_uri: `${site()}/api/oauth/google`, response_type: 'code', scope: GMAIL_SCOPES.join(' '), access_type: 'offline', prompt: 'consent', state })}` })
  })
  route('POST /channels/gmail/sync', async (c) => { const u = await mine(c, 'email'); if (u.sandbox) return c.json({ read: 0, kept: 0, simulated: true }); await limit(`mail:${u.tenant_id}`, 10, 600); try { return c.json((await syncMail(k, u.tenant_id, true)) ?? { read: 0, kept: 0, off: true }) } catch (e) { if (e instanceof ProviderError) throw new Blocked(409, 'gateway', e.message); throw e } })
  /** Google sends the manager back here. The sealed state proves which institution asked, and it works once. */
  app.get('/api/oauth/google', async (c) => {
    await limit(`oauth:${k.clientIp(c)}`, 20, 600)
    const back = (r: string) => c.redirect(`/?email=${r}#channels`, 302)
    let s: { t: string; u: string; n: string; at: number }
    try { s = JSON.parse(open(Buffer.from(c.req.query('state') ?? '', 'base64url').toString(), 'google-oauth')) } catch { return back('refused') }
    if (Date.now() - s.at > 10 * 60_000) return back('expired')
    const [row] = await db.tx('educrm_system', {}, (q) => q(`UPDATE integrations SET state_hash=NULL WHERE tenant_id=$1 AND provider='email' AND state_hash=$2 AND EXISTS (SELECT 1 FROM users WHERE id=$3 AND tenant_id=$1 AND role='manager' AND active) RETURNING settings`, [s.t, sha256(s.n), s.u]))
    if (!row) return back('expired')
    if (!c.req.query('code')) return back('refused')
    try {
      const t = await googleToken({ grant_type: 'authorization_code', code: c.req.query('code')!, redirect_uri: `${site()}/api/oauth/google` })
      if (!t.refresh_token || !t.scope?.includes('gmail.send')) return back('scope')
      const account = (await gmailProfile(t.access_token)).emailAddress
      await db.tx('educrm_system', {}, async (q) => { await put(q, s.t, 'email', { via: null, keys: null, secret: seal(t.refresh_token!, `${s.t}:email`), account, health_ok: true, health_at: new Date(), error: null, tested_at: null, live: false, settings: JSON.stringify({ ...row.settings, seen: [], reads: !!t.scope?.includes('gmail.readonly') }) }); await audit(q, 'educrm_system', { tenant: s.t, name: 'Google', role: 'system', ip: k.clientIp(c) }, { action: 'channel.changed', detail: { connected: 'Gmail', account: maskEmail(account) } }) })
      return back('connected')
    } catch (e) { if (e instanceof ProviderError) return back('failed'); throw e }
  })

  // ---------- Reports from the services. The secret is in the address, and a report only counts if it matches a message that EduCRM sent. ----------
  const loose = (raw: string): Row => { try { return JSON.parse(raw) } catch { return Object.fromEntries(new URLSearchParams(raw)) } }
  const caller = async (c: C, ch: Key) => {
    await limit(`hook:${k.clientIp(c)}`, 600, 60)
    const t = await db.tx('educrm_system', {}, async (q) => { const [t] = await q(`SELECT t.id, i.settings, i.keys FROM tenants t LEFT JOIN integrations i ON i.tenant_id=t.id AND i.provider=$2 WHERE t.intake_key=$1 AND NOT t.is_sandbox AND NOT t.test_mode`, [String(c.req.param('key')).slice(0, 40), ch]); return t && safeEqual(String(c.req.param('token')), hookToken(t.id, ch, t.settings?.n ?? 0)) && (t.keys || (await ownsProviders(q, t.id))) ? t : null })
    if (!t) throw new Blocked(401, 'bad_signature', 'This address is not valid.')
    return { tenant: t.id as string, own: keysOf(t.id, ch, t) }
  }
  const ours = async (q: Q, tenant: string, provider: string, refs: unknown[]) => (await q(`SELECT * FROM deliveries WHERE tenant_id=$1 AND provider=$2 AND (refs && $3::text[] OR id::text=ANY($3::text[])) LIMIT 1`, [tenant, provider, refs.filter(Boolean).map(String)]))[0] as Row | undefined
  const WATI: Record<string, Status> = { templateMessageSent: 'sent', templateMessageSent_v2: 'sent', sessionMessageSent: 'sent', sessionMessageSent_v2: 'sent', sentMessageDELIVERED: 'delivered', sentMessageDELIVERED_v2: 'delivered', sentMessageREAD: 'read', sentMessageREAD_v2: 'read', sentMessageREPLIED: 'read', sentMessageREPLIED_v2: 'read', templateMessageFailed: 'failed', sessionMessageFailed: 'failed' }
  app.post('/api/hooks/wati/:key/:token', async (c) => {
    const { tenant } = await caller(c, 'whatsapp'), all = loose(c.get('raw')), events = (Array.isArray(all) ? all : [all]).slice(0, 50) as Row[]; let n = 0
    await db.tx('educrm_system', {}, async (q) => {
      for (const e of events) {
        const type = String(e.eventType ?? '')
        if (type === 'message' && !e.owner && e.waId && (e.whatsappMessageId || e.id)) {
          const words = String(e.text ?? '').trim() || (e.type && e.type !== 'text' ? `Sent a ${String(e.type).replace(/[^a-z]/gi, '')}. Open WATI to see it.` : '')
          if (words) { await ingest(q, tenant, { channel: 'whatsapp', body: words.slice(0, 4000), mode: 'live', externalId: String(e.whatsappMessageId ?? e.id), from: { phone: `+${String(e.waId).replace(/\D/g, '')}`, name: e.senderName ? String(e.senderName) : undefined }, source: 'whatsapp' }, { tenant, name: 'WhatsApp', role: 'public', ip: k.clientIp(c) }); n++ }
          await put(q, tenant, 'whatsapp', { last_in: new Date() })
        } else if (WATI[type]) {
          const d = await ours(q, tenant, 'WATI', [e.localMessageId, e.id, e.whatsappMessageId])
          if (d) { await heard(q, d, WATI[type], 'WATI', { refs: [e.whatsappMessageId, e.id].filter(Boolean).map(String), error: WATI[type] === 'failed' ? String(e.failedDetail ?? e.failedCode ?? 'WhatsApp refused it.').slice(0, 200) : null }); n++ }
        }
      }
      await put(q, tenant, 'whatsapp', { webhook_at: new Date() })
    })
    return c.json({ received: n })
  })
  const spoke = (s: number) => (s < 60 ? `${s} seconds` : `${Math.round(s / 60)} ${Math.round(s / 60) === 1 ? 'minute' : 'minutes'}`)
  app.post('/api/hooks/exotel-call/:key/:token', async (c) => {
    const { tenant, own } = await caller(c, 'call'), b = loose(c.get('raw')), sid = String(b.CallSid ?? ''), d = sid ? await db.tx('educrm_system', {}, (q) => ours(q, tenant, 'Exotel calls', [sid, b.CustomField])) : undefined
    if (!d) return c.json({ received: 0 })
    // These reports are not signed, so the result is read again from Exotel itself.
    const x = (await withKeys(own, () => exotelCall(sid))).Call ?? {}, state = String(x.Status ?? '').toLowerCase(), long = x.Details?.ConversationDuration ?? b.ConversationDuration, talked = Number(long ?? 0) || 0 // Exotel's own record comes before what this unsigned report claims.
    const status: Status | null = state === 'completed' ? (talked > 0 ? 'delivered' : long == null || long === '' ? 'sent' : 'failed') : ['failed', 'busy', 'no-answer', 'canceled'].includes(state) ? 'failed' : state === 'in-progress' ? 'sent' : null
    await db.tx('educrm_system', {}, async (q) => {
      await put(q, tenant, 'call', { webhook_at: new Date() }); if (!status) return
      const news = await heard(q, d, status, 'Exotel', { refs: [sid], seconds: talked, error: status === 'failed' ? { busy: 'The line was busy.', 'no-answer': 'Nobody answered.', canceled: 'The call was cancelled.' }[state] ?? (state === 'completed' ? 'The student did not answer.' : 'The call could not be connected.') : null })
      if (!news) return // A repeated report changes nothing.
      if (d.interaction_id && status !== 'sent') await q(`UPDATE interactions SET body=$2 WHERE id=$1`, [d.interaction_id, status === 'delivered' ? `Phone call through Exotel${talked ? `, ${spoke(talked)}` : ''}.` : 'Phone call through Exotel. Nobody spoke.'])
      if (status === 'delivered' && d.student_id) await q(`UPDATE students SET last_outbound_at=now(), stage=CASE WHEN stage='new' THEN 'contacted' ELSE stage END, stage_since=CASE WHEN stage='new' THEN now() ELSE stage_since END WHERE id=$1`, [d.student_id])
    })
    return c.json({ received: 1 })
  })
  app.post('/api/hooks/exotel-sms/:key/:token', async (c) => {
    const { tenant, own } = await caller(c, 'sms'), b = loose(c.get('raw')), sid = String(b.SmsSid ?? ''), d = sid ? await db.tx('educrm_system', {}, (q) => ours(q, tenant, 'Exotel SMS', [sid, b.CustomField])) : undefined
    if (!d) return c.json({ received: 0 })
    const x = (await withKeys(own, () => exotelSms(sid))).SMSMessage ?? {}, state = String(x.Status ?? '').toLowerCase(), status: Status | null = state === 'sent' ? 'delivered' : ['failed', 'failed-dnd'].includes(state) ? 'failed' : state === 'submitted' ? 'sent' : null
    await db.tx('educrm_system', {}, async (q) => { await put(q, tenant, 'sms', { webhook_at: new Date() }); if (status) await heard(q, d, status, 'Exotel', { refs: [sid], error: status === 'failed' ? (state === 'failed-dnd' ? 'The student’s number blocks this kind of message.' : String(x.DetailedStatus ?? 'The network did not deliver it.').slice(0, 160)) : null }) })
    return c.json({ received: 1 })
  })
  /** The office phone passes on replies and says what happened to each message. A report about our own message is read again from the service. */
  app.post('/api/hooks/android-sms/:key/:token', async (c) => {
    const { tenant, own } = await caller(c, 'sms'), b = loose(c.get('raw')), p = (b.payload ?? {}) as Row, id = String(p.messageId ?? '').slice(0, 120); if (!own) throw new Blocked(401, 'bad_signature', 'This address is not valid.')
    if (b.event === 'sms:received') {
      const sender = normalisePhone(String(p.sender ?? p.phoneNumber ?? '')), said = String(p.message ?? '').trim()
      if (sender && said) await db.tx('educrm_system', {}, async (q) => {
        // Banks and shops write to this SIM too. Only a number that belongs to a student is kept.
        const [s] = await q(`SELECT student_id FROM student_contacts WHERE tenant_id=$1 AND kind='phone' AND blind_index=$2`, [tenant, hmac('index', `${tenant}:phone:${sender}`)]); await put(q, tenant, 'sms', { webhook_at: new Date(), ...(s ? { last_in: new Date() } : {}) })
        if (s) await ingest(q, tenant, { channel: 'sms', body: said.slice(0, 4000), mode: 'live', externalId: String(b.id ?? id), from: { studentId: s.student_id } }, { tenant, name: 'Office phone', role: 'public', ip: k.clientIp(c) })
      })
      return c.json({ received: 1 })
    }
    const d = id ? await db.tx('educrm_system', {}, (q) => ours(q, tenant, 'Office Android phone', [id])) : undefined; if (!d) return c.json({ received: 0 })
    const x = await withKeys(own, () => gateMessage(d.id)), state = String(x.state ?? ''), status = ({ Sent: 'sent', Delivered: 'delivered', Failed: 'failed' } as Record<string, Status>)[state] ?? null
    await db.tx('educrm_system', {}, async (q) => { await put(q, tenant, 'sms', { webhook_at: new Date() }); if (status) await heard(q, d, status, 'Office phone', { error: status === 'failed' ? String(p.reason ?? 'The phone could not send it.').slice(0, 160) : null }) }); return c.json({ received: 1 })
  })
  /** One address for every source of students: a website form, a Google Form, an advert, a portal or an automation tool. The usual field names are understood. */
  app.post('/api/hooks/leads/:key/:token', async (c) => {
    await limit(`hook:${k.clientIp(c)}`, 300, 60)
    const raw = loose(c.get('raw')), flat: Record<string, string> = {}, take = (o: any, deep = 0) => { for (const [a, v] of Object.entries(o ?? {}).slice(0, 80)) if (Array.isArray(v) && v.every((x) => typeof x !== 'object')) flat[a.toLowerCase().replace(/[^a-z]/g, '')] ??= v.join(', '); else if (v && typeof v === 'object') { if (deep < 3) take(v, deep + 1) } else if (v != null) flat[a.toLowerCase().replace(/[^a-z]/g, '')] ??= String(v) }; take(raw)
    const find = (...w: string[]) => (w.map((x) => flat[x]).find(Boolean) ?? Object.entries(flat).find(([a, v]) => v && w.some((x) => x.length > 3 && a.includes(x)))?.[1] ?? '').trim()
    const phone = find('phone', 'mobile', 'whatsapp', 'phonenumber', 'mobilenumber', 'contactnumber'), email = find('email', 'emailaddress'), name = find('name', 'fullname', 'studentname', 'yourname') || [flat.firstname, flat.lastname].filter(Boolean).join(' '), programme = find('programme', 'program', 'course'), said = find('message', 'question', 'comments', 'enquiry', 'query')
    if (!normalisePhone(phone) && !normaliseEmail(email)) throw new Blocked(400, 'invalid', 'A mobile number or an email address is needed. Name the fields name, phone, email, programme, city and message.')
    return db.tx('educrm_system', {}, async (q) => {
      const [t] = await q(`SELECT t.id, i.settings FROM tenants t LEFT JOIN integrations i ON i.tenant_id=t.id AND i.provider='leads' WHERE t.intake_key=$1 AND NOT t.is_sandbox AND NOT t.test_mode`, [c.req.param('key').slice(0, 40)])
      if (!t || !safeEqual(c.req.param('token'), hookToken(t.id, 'leads', t.settings?.n ?? 0))) throw new Blocked(401, 'bad_signature', 'This address is not valid.')
      const source = (c.req.query('from') || find('source', 'utmsource') || 'website form').replace(/[^\p{L}\p{N} ._-]/gu, '').slice(0, 40) || 'website form', id = find('id', 'leadid', 'responseid', 'submissionid')
      const r = await ingest(q, t.id, { channel: 'webchat', body: (said || `Sent an enquiry${programme ? ` about ${programme}` : ''}.`).slice(0, 4000), mode: 'live', externalId: `lead:${id || sha256(`${c.get('raw')}:${new Date().toISOString().slice(0, 13)}`)}`.slice(0, 120), meta: { form: true }, from: { name: name || undefined, phone: phone || undefined, email: email || undefined }, programme, city: find('city', 'town', 'location'), source }, { tenant: t.id, name: `Student source: ${source}`, role: 'public', ip: k.clientIp(c) })
      await put(q, t.id, 'leads', { webhook_at: new Date() }); return c.json({ ok: true, created: r.created, repeated: r.repeated })
    })
  })
  /** The institution's own application form tells EduCRM that a student started or finished. Signed with a secret that both sides know. */
  app.post('/api/hooks/application/:key', async (c) => {
    await limit(`hook:${k.clientIp(c)}`, 300, 60)
    return db.tx('educrm_system', {}, async (q) => {
      const [t] = await q(`SELECT id FROM tenants WHERE intake_key=$1`, [c.req.param('key').slice(0, 40)])
      const signed = t && hookSigned(c.get('raw'), c.req.header('x-educrm-signature'), hmac('form', t.id))
      if (!signed) throw new Blocked(401, 'bad_signature', 'Signature check failed.')
      const b = z.strictObject({ id: text(120), event: z.enum(['started', 'submitted']), phone: z.string().max(20).optional(), email: z.string().max(120).optional() }).parse(body(c))
      return c.json(await applied(q, t.id, b, { tenant: t.id, name: 'Application form', role: 'system', ip: k.clientIp(c) }))
    })
  })
}
/** What a WhatsApp Cloud API webhook says about messages we sent. System role. */
export async function metaReports(q: Q, tenant: string, b: any) {
  for (const s of (b?.entry ?? []).flatMap((e: any) => (e.changes ?? []).flatMap((x: any) => x.value?.statuses ?? [])).slice(0, 50)) {
    const status = ({ sent: 'sent', delivered: 'delivered', read: 'read', failed: 'failed' } as Record<string, Status>)[s.status]; if (!status || !s.id) continue
    const [d] = await q(`SELECT * FROM deliveries WHERE tenant_id=$1 AND provider='WhatsApp Cloud API' AND refs && ARRAY[$2]::text[]`, [tenant, String(s.id)])
    if (d) await heard(q, d, status, 'WhatsApp', { error: status === 'failed' ? String(s.errors?.[0]?.title ?? 'WhatsApp refused it.').slice(0, 200) : null })
  }
  await put(q, tenant, 'whatsapp', { webhook_at: new Date() })
}
