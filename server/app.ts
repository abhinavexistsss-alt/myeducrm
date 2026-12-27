import { Hono, type Context } from 'hono'
import { getCookie, setCookie, deleteCookie } from 'hono/cookie'
import { bodyLimit } from 'hono/body-limit'
import { HTTPException } from 'hono/http-exception'
import { z } from 'zod'
import { asRole, type Q, type Row } from './db.js'
import { Blocked, Jwk, text, uuid, type Env, type Log, type Options, type Settings, type Shared, type User } from './http.js'
import { ACTIONS, may, ROLE_NAME, ROUTES, type Action } from './roles.js'
import type { Member } from './roster.js'
import { audit, verifyChain, type Who } from './audit.js'
import { checkPassword, hashPassword, hmac, sha256, token, verifyDevice, safeEqual } from './crypto.js'
import { GatewayError, hookSigned, ingest, parseWhatsapp, whatsappSigned } from './gateway.js'
import { normaliseEmail, normalisePhone, scrub } from './privacy.js'
import { newCode, seedTenant } from './seed.js'
import { FIELDS, TOPICS } from './insight.js'
import { inventedCall, type Record_ } from './assist.js'
import { isOn, sweep } from './auto.js'
import { answerFor, nextFor, STALL, type Loop, type Next } from './next.js'
import { studentRoutes } from './routes-students.js'
import { teamRoutes } from './routes-team.js'
import { aiRoutes } from './routes-ai.js'
import { channelRoutes, metaKeys, metaReports } from './routes-channels.js'
import { setupRoutes } from './routes-setup.js'
import { aiState } from './office-ai.js'
import { ownsProviders } from './deliver.js'

const DRILL_NET = '203.0.113.0/24' // Reserved for documentation, so nobody can be on it.
const VIEW_LIMIT = { counsellor: 40, lead: 80, manager: 120 }, LIST_LIMIT = { counsellor: 60, lead: 150, manager: 250 }
const DAY_LIMIT = { counsellor: 150, lead: 300, manager: 500 }
/** The names people see on the forms, for a message that says what to correct. */
const FIELD: Record<string, string> = { team_id: 'team', phone: 'mobile number', email: 'email address', programmes: 'programmes', capacity: 'most students at once', reply_minutes: 'minutes for the first reply', stall: 'days without progress', cidr: 'network address', label: 'name', body: 'text' }


export function createApp({ db, clientIp, demo, secureCookies }: Options) {
  const app = new Hono<Env>()
  const COOKIE = secureCookies ? '__Host-educrm' : 'educrm'
  const cookie = { httpOnly: true, secure: secureCookies, sameSite: 'Strict', path: '/', maxAge: 8 * 3600 } as const

  app.use('*', async (c, next) => {
    await next()
    c.header('Cache-Control', 'no-store')
    c.header('X-Content-Type-Options', 'nosniff')
    c.header('Referrer-Policy', 'no-referrer')
  })
  app.use('*', bodyLimit({ maxSize: 64 * 1024 }))
  app.onError(async (e, c) => {
    if (e instanceof Blocked) {
      const who = c.get('who')
      if (who && e.log) await db.tx('educrm_system', {}, (q) => audit(q, 'educrm_system', who, { ...e.log!, outcome: 'blocked', detail: { reason: e.code, ...e.log!.detail } })).catch(() => console.error('audit write failed'))
      return c.json({ ...e.extra, error: e.code, message: e.message }, e.status)
    }
    if (e instanceof GatewayError) return c.json({ error: 'gateway', message: e.message }, 409)
    if (e instanceof z.ZodError) return c.json({ error: 'invalid', message: `Check these details: ${[...new Set(e.issues.map((i) => FIELD[String(i.path[0])] ?? String(i.path[0] ?? 'the form').replace(/_/g, ' ')))].join(', ')}.`, fields: e.issues.map((i) => i.path.join('.')) }, 400)
    if (e instanceof HTTPException) return e.getResponse()
    console.error('request failed', c.req.method, e instanceof Error ? e.name : '', (e as { code?: string }).code ?? '') // A kind and a code, never the text: it could hold student data.
    return c.json({ error: 'server', message: 'Something went wrong. Nothing was changed.' }, 500)
  })

  async function limit(bucket: string, max: number, seconds: number) {
    const [r] = await db.tx('educrm_system', {}, (q) => q(
      `INSERT INTO rate_counters (bucket,window_start) VALUES ($1, to_timestamp(floor(extract(epoch from now())/$2::int)*$2::int))
       ON CONFLICT (bucket,window_start) DO UPDATE SET hits=rate_counters.hits+1 RETURNING hits`, [bucket, seconds]))
    if (r.hits > max) throw new Blocked(429, 'too_many_requests', 'Too many requests. Wait a minute and try again.')
  }
  const readJson = (c: Context<Env>) => { try { return JSON.parse(c.get('raw') || '{}') } catch { throw new Blocked(400, 'invalid', 'The request is not valid JSON.') } }
  app.use('*', async (c, next) => { c.set('raw', c.req.method === 'GET' ? '' : await c.req.text()); await next() })

  const tidy = () => db.owner(async (q) => { await q(`DELETE FROM nonces WHERE seen_at < now()-interval '10 minutes'`); await q(`DELETE FROM rate_counters WHERE window_start < now()-interval '2 hours'`); await q(`DELETE FROM sessions WHERE expires_at < now()`) })
  /** Checks 1 to 3: registered device, office network, and a fresh signature from the device's own key. */
  async function checkDevice(c: Context<Env>) {
    const ip = clientIp(c), id = c.req.header('x-device') ?? '', ts = c.req.header('x-ts') ?? '', nonce = c.req.header('x-nonce') ?? '', sig = c.req.header('x-sig') ?? ''
    if (!uuid.safeParse(id).success) throw new Blocked(401, 'device_unknown', 'This device is not registered. Ask a manager for a registration code.')
    const [d] = await db.tx('educrm_system', {}, (q) => q(
      `SELECT d.id, d.tenant_id, d.label, d.kind, d.public_key, d.status, t.is_sandbox, coalesce(t.drill_until > now(), false) AS drill,
        CASE WHEN t.drill_until > now() THEN $2::inet <<= '${DRILL_NET}'::cidr ELSE EXISTS (SELECT 1 FROM networks n WHERE n.tenant_id=t.id AND $2::inet <<= n.cidr) END AS on_network
       FROM devices d JOIN tenants t ON t.id=d.tenant_id WHERE d.id=$1`, [id, ip]))
    if (!d) throw new Blocked(401, 'device_unknown', 'This device is not registered. Ask a manager for a registration code.')
    c.set('who', { tenant: d.tenant_id, name: d.label, role: 'device', device: d.id, ip })
    const log = { action: 'access.device' }
    const u = new URL(c.req.url)
    const message = [c.req.method, u.pathname + u.search, ts, nonce, sha256(c.get('raw'))].join('\n')
    // Unsigned traffic is counted apart from real devices, so noise from the same address cannot lock staff out or flood the record.
    if (!/^\d{13}$/.test(ts) || !/^[\w-]{16,64}$/.test(nonce) || !(await verifyDevice(d.public_key, message, sig))) { await limit(`bad:${ip}`, 60, 60); throw new Blocked(401, 'bad_signature', 'This request was not signed by the registered device.', log) }
    await limit(`dev:${d.id}`, 600, 60)
    if (Math.abs(Date.now() - Number(ts)) > 60_000) throw new Blocked(401, 'stale_request', 'This request is too old. Reload the page.', log)
    if (d.status !== 'active') throw new Blocked(403, 'device_revoked', 'A manager removed this device. It can no longer open student data.', log)
    const [fresh] = await db.tx('educrm_system', {}, (q) => q(`INSERT INTO nonces (device_id,nonce) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING nonce`, [d.id, nonce]))
    if (Math.random() < 0.005) await tidy()
    if (!fresh) throw new Blocked(401, 'replayed', 'This request was already used once.', log)
    return { ...d, ip } as Row
  }
  function requireNetwork(d: Row) {
    if (!d.on_network) throw new Blocked(403, 'outside_office', 'You are not on the office network. Student data opens only in the office.', { action: 'access.network', detail: d.drill ? { drill: true } : {} })
  }
  async function newSession(q: Q, c: Context, tenant: string, user: string, device: string) {
    const t = token()
    await q(`INSERT INTO sessions (tenant_id,user_id,device_id,token_hash,expires_at) VALUES ($1,$2,$3,$4,now()+interval '8 hours')`, [tenant, user, device, sha256(t)])
    setCookie(c, COOKIE, t, cookie)
  }
  /** A page that only checks for changes must not keep an empty desk signed in, so those two calls do not count as activity. */
  const staff = async (c: Context<Env>, next: () => Promise<void>) => {
    const d = await checkDevice(c)
    requireNetwork(d)
    const [u] = await db.tx('educrm_system', {}, (q) => q(
      `UPDATE sessions s SET last_seen_at=CASE WHEN $3 THEN s.last_seen_at ELSE now() END FROM users u, tenants t
       WHERE s.token_hash=$1 AND s.device_id=$2 AND s.expires_at>now() AND s.last_seen_at>now()-interval '30 minutes' AND u.id=s.user_id AND u.active AND t.id=s.tenant_id
       RETURNING u.id,u.tenant_id,u.team_id,u.name,u.role,t.is_sandbox AS sandbox,(t.is_sandbox OR t.test_mode) AS pretend,(t.activated_at IS NOT NULL) AS open,t.name AS institution,t.intake_key AS intake,s.id AS session`, [sha256(getCookie(c, COOKIE) ?? ''), d.id, /^\/api\/staff\/(pulse|students\/[^/]+\/stamp)$/.test(c.req.path)]))
    if (!u) throw new Blocked(401, 'signed_out', 'Sign in to continue.')
    c.set('user', { ...u, device: d.id } as User)
    c.set('who', { tenant: u.tenant_id, id: u.id, name: u.name, role: u.role, device: d.id, ip: d.ip })
    await limit(`user:${u.id}`, 400, 60)
    await next()
  }
  const tx = <T,>(c: Context<Env>, fn: (q: Q, log: (e: Parameters<typeof audit>[3]) => Promise<void>) => Promise<T>) => {
    const u = c.get('user'), who = c.get('who')
    return db.tx('educrm_app', { tenant: u.tenant_id, user: u.id, team: u.team_id, role: u.role }, (q) => fn(q, (e) => audit(q, 'educrm_app', who, e)))
  }
  /** Row-level security decides. A student outside the user's records looks exactly like one that does not exist, and the attempt is logged. */
  async function mustSee(c: Context<Env>, q: Q, id: string) {
    const [s] = uuid.safeParse(id).success ? await q(`SELECT * FROM students WHERE id=$1`, [id]) : []
    if (!s) throw new Blocked(404, 'not_found', 'No such student in your list.', { action: 'access.student', detail: { requested: String(id).slice(0, 40) } })
    return s
  }
  const seenIn10 = `at > now()-interval '10 minutes'`

  // ---------- Open to the public ----------
  app.get('/api/health', (c) => c.json({ ok: true, now: Date.now(), demo, ai: process.env.OLLAMA_URL ? 'local-model' : 'rules' }))

  app.post('/api/demo/start', async (c) => {
    if (!demo) throw new Blocked(404, 'not_found', 'Not found.')
    const ip = clientIp(c)
    await limit(`demo:${ip}`, 30, 3600)
    await limit('demo:all', 400, 3600)
    const b = z.strictObject({ publicKey: Jwk }).parse(readJson(c))
    await db.owner(async (q) => {
      for (const t of await q(`SELECT id FROM tenants WHERE is_sandbox AND (created_at < now()-interval '48 hours' OR (SELECT count(*) FROM tenants WHERE is_sandbox) > 3000) ORDER BY created_at LIMIT 10`)) {
        await q(`SELECT set_config('app.purging_tenant',$1,true)`, [t.id]); await q(`DELETE FROM tenants WHERE id=$1 AND is_sandbox`, [t.id])
      }
    })
    await tidy()
    return db.tx('educrm_system', {}, async (q) => {
      const s = await seedTenant(q, { sandbox: true })
      await q(`INSERT INTO networks (tenant_id,label,cidr) VALUES ($1,'Your current network',$2::inet::cidr)`, [s.tenant, ip])
      const [d] = await q(`INSERT INTO devices (tenant_id,label,public_key,enrolled_by) VALUES ($1,'This browser',$2,$3) RETURNING id`, [s.tenant, JSON.stringify(b.publicKey), s.users[7].id])
      await newSession(q, c, s.tenant, s.users.find((u) => u.role === 'manager').id, d.id) // The manager sees everything, so a visitor starts there.
      await audit(q, 'educrm_system', { tenant: s.tenant, name: 'Demo setup', role: 'system', device: d.id, ip }, { action: 'device.registered', detail: { label: 'This browser' } })
      return c.json({ device: d.id })
    })
  })

  const intakeTenant = async (q: Q, key: string) => { const [t] = await q(`SELECT id, name, is_sandbox, (is_sandbox OR test_mode) AS pretend, activated_at IS NOT NULL AS open FROM tenants WHERE intake_key=$1`, [key.slice(0, 40)]); if (!t) throw new Blocked(404, 'not_found', 'This enquiry page does not exist.'); return t }
  const visitorWho = (tenant: string, ip: string, name = 'Student'): Who => ({ tenant, name, role: 'public', ip })
  app.get('/api/public/:key', async (c) => { await limit(`pub:${clientIp(c)}`, 120, 60); const t = await db.tx('educrm_system', {}, async (q) => { const x = await intakeTenant(q, c.req.param('key')); return (await q(`SELECT name, programmes, activated_at IS NOT NULL AS open, (is_sandbox OR test_mode) AS pretend FROM tenants WHERE id=$1`, [x.id]))[0] }); return c.json({ institution: t.name, programmes: t.programmes, open: t.open, pretend: t.pretend }) })
  app.post('/api/public/:key/enquiry', async (c) => {
    const ip = clientIp(c); await limit(`enq:${ip}`, 12, 600)
    const b = z.strictObject({ name: text(80), phone: z.string().max(20), email: z.string().max(120).optional(), programme: z.string().max(60).default(''), city: z.string().max(60).default(''), message: text(1000) }).parse(readJson(c))
    if (!normalisePhone(b.phone)) throw new Blocked(400, 'phone', 'Enter a 10-digit mobile number.')
    return db.tx('educrm_system', {}, async (q) => {
      const t = await intakeTenant(q, c.req.param('key'))
      if (!t.open) throw new Blocked(409, 'closed', 'This admissions office is not open yet. Please try again later.')
      const v = token(), vid = crypto.randomUUID()
      const r = await ingest(q, t.id, { channel: 'webchat', body: b.message, mode: 'live', visitorId: vid, from: { name: b.name, phone: b.phone }, programme: b.programme, city: b.city, source: 'web chat' }, visitorWho(t.id, ip))
      // An email typed here is not stored: whoever got in first could otherwise receive the student's mail.
      // Anyone can type anyone's number. The visitor sees only messages of this one chat, and staff see that a match is not confirmed.
      await q(`INSERT INTO chat_visitors (token_hash,tenant_id,student_id,id,unverified) VALUES ($1,$2,$3,$4,$5)`, [sha256(v), t.id, r.student, vid, !r.created])
      return c.json({ visitor: v })
    })
  })
  const visitor = async (q: Q, c: Context) => { const [v] = await q(`SELECT * FROM chat_visitors WHERE token_hash=$1 AND created_at>now()-interval '1 day'`, [sha256(c.req.header('x-visitor') ?? '')]); if (!v) throw new Blocked(401, 'chat_ended', 'This chat has ended. Start a new one.'); return v }
  app.get('/api/public-chat', async (c) => { await limit(`chat:${clientIp(c)}`, 120, 60); return c.json(await db.tx('educrm_system', {}, async (q) => { const v = await visitor(q, c); return { messages: await q(`SELECT id, direction, body, at FROM interactions WHERE visitor_id=$1 ORDER BY at LIMIT 100`, [v.id]) } })) })
  app.post('/api/public-chat', async (c) => {
    const ip = clientIp(c); await limit(`chatpost:${ip}`, 20, 60)
    const b = z.strictObject({ message: text(1000) }).parse(readJson(c))
    await db.tx('educrm_system', {}, async (q) => { const v = await visitor(q, c); await ingest(q, v.tenant_id, { channel: 'webchat', mode: 'live', body: b.message, visitorId: v.id, from: { studentId: v.student_id } }, visitorWho(v.tenant_id, ip)) })
    return c.json({ ok: true })
  })

  // ---------- Provider webhooks: signed, and safe to deliver twice ----------
  app.get('/api/hooks/whatsapp/:key?', async (c) => { await limit(`hook:${clientIp(c)}`, 300, 60); const t = (await db.tx('educrm_system', {}, (q) => metaKeys(q, c.req.param('key')))).verify; return t && safeEqual(c.req.query('hub.verify_token') ?? '', t) ? c.text((c.req.query('hub.challenge') ?? '').replace(/\W/g, '')) : c.text('Forbidden', 403) })
  app.post('/api/hooks/whatsapp/:key', async (c) => {
    await limit(`hook:${clientIp(c)}`, 300, 60)
    const m = await db.tx('educrm_system', {}, (q) => metaKeys(q, c.req.param('key'))), secret = m.secret
    if (!secret || !whatsappSigned(c.get('raw'), c.req.header('x-hub-signature-256'), secret)) throw new Blocked(401, 'bad_signature', 'Signature check failed.')
    // Meta signs the words, not the address. So the report must be about our own number, and only the institution that owns it may receive it.
    const all = readJson(c) as any, ours = { entry: (Array.isArray(all?.entry) ? all.entry : []).map((e: any) => ({ changes: (Array.isArray(e?.changes) ? e.changes : []).filter((x: any) => x?.value?.metadata?.phone_number_id === m.number) })) }, events = parseWhatsapp(ours)
    await db.tx('educrm_system', {}, async (q) => { const t = await intakeTenant(q, c.req.param('key')); if (t.pretend || (!m.own && !(await ownsProviders(q, t.id)))) throw new Blocked(401, 'bad_signature', 'This address is not valid.'); await metaReports(q, t.id, ours); for (const e of events) await ingest(q, t.id, e, visitorWho(t.id, clientIp(c), 'WhatsApp')) })
    return c.json({ received: events.length })
  })
  app.post('/api/hooks/:channel{call|sms|email|video}/:key', async (c) => {
    await limit(`hook:${clientIp(c)}`, 300, 60)
    const channel = z.enum(['call', 'sms', 'email', 'video']).parse(c.req.param('channel'))
    return db.tx('educrm_system', {}, async (q) => {
      const t = await intakeTenant(q, c.req.param('key'))
      if (!hookSigned(c.get('raw'), c.req.header('x-educrm-signature'), hmac('hook', t.id))) throw new Blocked(401, 'bad_signature', 'Signature check failed.')
      const b = z.strictObject({ id: text(120), body: text(4000), name: z.string().max(80).optional(), phone: z.string().max(20).optional(), email: z.string().max(120).optional() }).parse(readJson(c))
      if (!(b.phone && normalisePhone(b.phone)) && !(b.email && normaliseEmail(b.email))) throw new Blocked(400, 'invalid', 'A valid phone or email is needed to identify the student.')
      const r = await ingest(q, t.id, { channel, externalId: b.id, body: b.body, mode: 'live', from: b }, visitorWho(t.id, clientIp(c), 'Provider webhook'))
      return c.json({ created: r.created, repeated: r.repeated })
    })
  })

  // ---------- Device registration and sign-in ----------
  app.post('/api/enrol', async (c) => {
    const ip = clientIp(c); await limit(`enrol:${ip}`, 10, 600)
    const b = z.strictObject({ code: text(20), publicKey: Jwk }).parse(readJson(c))
    return db.tx('educrm_system', {}, async (q) => {
      const [e] = await q(`UPDATE enrolment_codes e SET used_at=now() WHERE code_hash=$1 AND used_at IS NULL AND expires_at>now() AND EXISTS (SELECT 1 FROM networks n JOIN tenants t ON t.id=n.tenant_id WHERE n.tenant_id=e.tenant_id AND $2::inet <<= n.cidr AND (t.drill_until IS NULL OR t.drill_until<now())) RETURNING *`, [sha256(b.code.toUpperCase()), ip])
      if (!e) throw new Blocked(403, 'code', 'This code is wrong, used, expired, or you are not on the office network.')
      const [d] = await q(`INSERT INTO devices (tenant_id,label,public_key,enrolled_by,kind) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [e.tenant_id, e.label, JSON.stringify(b.publicKey), e.created_by, e.kind])
      await audit(q, 'educrm_system', { tenant: e.tenant_id, name: e.label, role: 'device', device: d.id, ip }, { action: 'device.registered', detail: { label: e.label } })
      return c.json({ device: d.id })
    })
  })
  const DUMMY = hashPassword('no such user')
  app.post('/api/login', async (c) => {
    const d = await checkDevice(c); requireNetwork(d)
    if (d.kind !== 'browser') throw new Blocked(403, 'role', 'Nobody can sign in from an AI computer.', { action: 'access.login' })
    await limit(`login:${d.ip}`, 20, 300)
    const b = z.strictObject({ email: z.string().max(120), password: z.string().min(1).max(200) }).parse(readJson(c))
    const [u] = await db.tx('educrm_system', {}, (q) => q(`SELECT id,name,role,password_hash,locked_until>now() AS locked FROM users WHERE tenant_id=$1 AND email=$2 AND active`, [d.tenant_id, b.email.trim().toLowerCase()]))
    const ok = await checkPassword(b.password, u?.password_hash ?? (await DUMMY))
    if (!u?.password_hash || !ok || u.locked) {
      if (u && !u.locked) await db.tx('educrm_system', {}, (q) => q(`UPDATE users SET failed_logins=failed_logins+1, locked_until=CASE WHEN (failed_logins+1)%5=0 THEN now()+interval '15 minutes' ELSE locked_until END WHERE id=$1`, [u.id]))
      throw new Blocked(401, 'login', 'The email or password is wrong, or the account is paused for 15 minutes.', { action: 'access.login' })
    }
    await db.tx('educrm_system', {}, async (q) => {
      await q(`UPDATE users SET failed_logins=0 WHERE id=$1`, [u.id])
      await newSession(q, c, d.tenant_id, u.id, d.id)
      await audit(q, 'educrm_system', { ...c.get('who'), id: u.id, name: u.name, role: u.role }, { action: 'session.started' })
    })
    return c.json({ ok: true })
  })
  app.post('/api/demo/rejoin', async (c) => {
    const d = await checkDevice(c)
    if (!d.is_sandbox || !demo) throw new Blocked(404, 'not_found', 'Not found.')
    await db.tx('educrm_system', {}, async (q) => {
      await q(`DELETE FROM networks WHERE tenant_id=$1 AND label='Your current network'`, [d.tenant_id])
      await q(`INSERT INTO networks (tenant_id,label,cidr) VALUES ($1,'Your current network',$2::inet::cidr)`, [d.tenant_id, d.ip])
      await q(`UPDATE tenants SET drill_until=NULL WHERE id=$1`, [d.tenant_id])
      await audit(q, 'educrm_system', c.get('who'), { action: 'network.changed', detail: { by: 'demo rejoin' } })
    })
    return c.json({ ok: true })
  })

  // ---------- Everything below needs a registered device, the office network and a session ----------
  const s = new Hono<Env>(), added = new Set<string>()
  s.use('*', staff)
  /** The only way to add a staff route. Its name must be in roles.ts, and that line decides who may use it. */
  const route: Shared['route'] = (name, h) => {
    const [method, path] = name.split(' '), action: Action | undefined = ROUTES[name]
    if (!action) throw new Error(`Route without a permission: ${name}`)
    added.add(name)
    s.on(method, path, async (c) => {
      const u = c.get('user')
      if (!may(u.role, action)) throw new Blocked(403, 'role', `This is not part of your role. ${ROLE_NAME[u.role]}s cannot do this: ${ACTIONS[action].name.toLowerCase()}.`, { action: 'access.role', detail: { route: `${c.req.method} ${c.req.path.replace(/[0-9a-f-]{36}/g, ':id')}` } })
      return h(c)
    })
  }
  const settings = async (q: Q): Promise<Settings> => {
    const [t] = await asRole(q, 'educrm_system', 'educrm_app', () => q(`SELECT rules_off, ai_model, stall, programmes, reply_minutes, leads_approve, device_ai FROM tenants WHERE id=app_tenant()`))
    return { on: isOn(t?.rules_off ?? []), model: t?.ai_model ?? null, stall: { ...STALL, ...t?.stall }, programmes: (t?.programmes ?? []) as string[], reply: t?.reply_minutes ?? 60, leads: !!t?.leads_approve, deviceAi: !!t?.device_ai }
  }
  /** Adds the next step to each row. One query per table, however many students there are. */
  async function withNext(q: Q, rows: Row[], set: Settings): Promise<Member[]> {
    const ids = rows.map((r) => r.id), by = (xs: Row[]) => { const m = new Map<string, any[]>(); for (const x of xs) { const had = m.get(x.student_id); if (had) had.push(x); else m.set(x.student_id, [x]) } return m }
    const loops = by(await q(`SELECT id,student_id,kind,topic,text,due_at,opened_at,source_interaction_id FROM loops WHERE student_id=ANY($1::uuid[]) AND status='open' ORDER BY opened_at`, [ids]))
    const facts = by(await q(`SELECT student_id,field,value,basis,quote,source_interaction_id FROM facts WHERE student_id=ANY($1::uuid[]) ORDER BY created_at`, [ids]))
    const docs = by(await q(`SELECT student_id,doc FROM student_docs WHERE student_id=ANY($1::uuid[])`, [ids])), answers = await q(`SELECT id,topic,programme,title,body FROM answers`) as any[]
    return rows.map((r) => {
      const mine = loops.get(r.id) ?? [], known = facts.get(r.id) ?? [], next = nextFor({ s: r, loops: mine, answers, facts: known, docs: docs.get(r.id)?.map((d) => d.doc), on: set.on, stall: set.stall })
      const aside = r.snoozed_until && +new Date(r.snoozed_until) > Date.now() && next.kind !== 'late', asks = mine.filter((l) => l.kind === 'question')
      return { ...r, asks: asks.map((l) => ({ topic: l.topic, text: l.text, at: l.opened_at, ready: !!answerFor(answers, l.topic, r.programme) })), topics: [...new Set(asks.map((l) => l.topic))], worries: [...new Set(known.filter((f) => f.field === 'concern').map((f) => f.value))],
        next: aside ? { ...next, kind: 'waiting', by: 'none', score: 1, title: 'Set aside for later', why: `You chose to come back to this. Until then: ${next.title.toLowerCase()}.` } as Next : next } as Member
    })
  }
  /** Every student this person may see, once, with the same facts for every page. Row-level security decides who is in it. */
  const roster = async (q: Q, set: Settings, owner: string | null = null) => withNext(q, await q(`SELECT x.*, (x.source='web chat' AND x.stage='new' AND x.last_outbound_at IS NULL) AS cold FROM (${LIST} WHERE $1::uuid IS NULL OR s.owner_id=$1) x`, [owner]), set)
  // Lists: small pages, no contacts at all, and a limit on how many different students one person can page through.
  const LIST = `SELECT s.id,s.name,s.city,s.programme,s.source,s.stage,s.stage_since,s.escalated,s.escalation_note,s.owner_id,s.team_id,s.version,s.lost_reason,s.allocation_reason,s.created_at,s.last_inbound_at,s.last_outbound_at,u.name AS owner,
     (SELECT count(*)::int FROM loops l WHERE l.student_id=s.id AND l.status='open' AND l.kind='question') AS questions,
     (SELECT min(l.opened_at) FROM loops l WHERE l.student_id=s.id AND l.status='open' AND l.kind='question') AS waiting_since,
     (SELECT l.text FROM loops l WHERE l.student_id=s.id AND l.status='open' AND l.kind='question' ORDER BY l.opened_at DESC LIMIT 1) AS question,
     (SELECT i.channel FROM interactions i WHERE i.student_id=s.id AND i.direction='in' AND i.channel IN ('whatsapp','sms','email','webchat') ORDER BY i.at DESC LIMIT 1) AS last_channel, s.snoozed_until,
     (SELECT min(l.due_at) FROM loops l WHERE l.student_id=s.id AND l.status='open' AND l.kind='promise') AS due_at,
     (SELECT l.text FROM loops l WHERE l.student_id=s.id AND l.status='open' AND l.kind='promise' ORDER BY l.due_at LIMIT 1) AS promise,
     (SELECT max(l.moves) FROM loops l WHERE l.student_id=s.id AND l.status='open' AND l.kind='promise') AS moves,
     (SELECT min(l.first_due) FROM loops l WHERE l.student_id=s.id AND l.status='open' AND l.kind='promise') AS first_due,
     (SELECT max(l.tries) FROM loops l WHERE l.student_id=s.id AND l.status='open' AND l.kind='promise') AS tries,
     (SELECT l.text FROM loops l WHERE l.student_id=s.id AND l.dropped AND l.closed_by=s.owner_id AND l.closed_at>now()-interval '3 days' ORDER BY l.closed_at DESC LIMIT 1) AS dropped
     FROM students s LEFT JOIN users u ON u.id=s.owner_id`
  async function disclose(c: Context<Env>, q: Q, log: Log, ids: string[], view: string) {
    const u = c.get('user')
    await q(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`reader:${u.id}`]) // One count at a time, so parallel requests cannot slip past the limit.
    const seen = await asRole(q, 'educrm_system', 'educrm_app', () => q(`SELECT DISTINCT jsonb_array_elements_text(detail->'ids') AS id FROM audit_log WHERE tenant_id=$1 AND actor_id=$2 AND action='list.viewed' AND outcome='allowed' AND ${seenIn10}`, [u.tenant_id, u.id]))
    const known = new Set(seen.map((r) => r.id)), fresh = ids.filter((i) => !known.has(i))
    if (known.size + fresh.length > LIST_LIMIT[u.role]) throw new Blocked(429, 'harvest_limit', 'You opened too many different students in ten minutes. Wait, or ask your Team Lead.', { action: 'harvest.stopped', detail: { students: known.size, limit: LIST_LIMIT[u.role] } })
    if (fresh.length) await log({ action: 'list.viewed', detail: { view, count: fresh.length, ids: fresh } })
  }
  const doSweep = (tenant: string) => db.tx('educrm_system', {}, (q) => sweep(q, tenant)).catch(() => console.error('automation sweep failed'))
  const system: Shared['system'] = (c, fn) => { const u = c.get('user'), who = c.get('who'); return db.tx('educrm_system', { tenant: u.tenant_id, user: u.id, team: u.team_id, role: u.role }, (q) => fn(q, (e) => audit(q, 'educrm_system', who, e))) }
  /** Everything known about one student. The caller must have passed mustSee, so row-level security has already decided. */
  async function record(q: Q, st: Row, set: Settings): Promise<Record_> {
    const [s] = await q(`SELECT x.*, (x.source='web chat' AND x.stage='new' AND x.last_outbound_at IS NULL) AS cold FROM (${LIST} WHERE s.id=$1) x`, [st.id])
    const timeline = await q(`SELECT i.id,i.channel,i.direction,i.body,i.meta - 'original' AS meta,i.mode,i.at,u.name AS actor,
       (SELECT jsonb_build_object('id',d.id,'provider',d.provider,'account',d.account,'to',d.sent_to,'status',d.status,'error',d.error,'seconds',d.seconds,'ref',d.refs[1],'history',d.history,'at',d.updated_at) FROM deliveries d WHERE d.interaction_id=i.id ORDER BY d.at DESC LIMIT 1) AS delivery
       FROM interactions i LEFT JOIN users u ON u.id=i.actor_id WHERE i.student_id=$1 ORDER BY i.at DESC LIMIT 100`, [st.id])
    const loops = await q(`SELECT id,kind,topic,text,due_at,status,opened_at,source_interaction_id FROM loops WHERE student_id=$1 AND status='open' ORDER BY due_at NULLS FIRST, opened_at`, [st.id]) as unknown as Loop[]
    const facts = await q(`SELECT f.id,f.field,f.value,f.basis,f.quote,f.source_interaction_id,i.channel,i.at,u.name AS approved_by FROM facts f LEFT JOIN interactions i ON i.id=f.source_interaction_id LEFT JOIN users u ON u.id=f.approved_by WHERE f.student_id=$1 ORDER BY f.created_at`, [st.id]) as any[]
    const docs = (await q(`SELECT doc FROM student_docs WHERE student_id=$1`, [st.id])).map((d) => d.doc as string), answers = await q(`SELECT id,topic,programme,title,body FROM answers`) as any[]
    return { s, timeline, loops, facts, docs, answers, next: nextFor({ s, loops, answers, facts, docs, on: set.on, stall: set.stall }) }
  }
  /** Opening a record and asking about it read the same words, so they share one limit. */
  async function mayOpen(c: Context<Env>, q: Q, st: Row) {
    const u = c.get('user')
    await q(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`reader:${u.id}`])
    const [n] = await asRole(q, 'educrm_system', 'educrm_app', () => q(`SELECT count(DISTINCT student_id) FILTER (WHERE ${seenIn10})::int AS n, count(DISTINCT student_id)::int AS day, bool_or(student_id=$3 AND ${seenIn10}) AS again, bool_or(student_id=$3) AS today FROM audit_log WHERE tenant_id=$1 AND actor_id=$2 AND action IN ('student.viewed','copilot.used') AND outcome='allowed' AND at > now()-interval '1 day'`, [u.tenant_id, u.id, st.id]))
    if ((n.n >= VIEW_LIMIT[u.role] && !n.again) || (n.day >= DAY_LIMIT[u.role] && !n.today)) throw new Blocked(429, 'harvest_limit', 'You opened too many different students. Wait, or ask your Team Lead.', { action: 'harvest.stopped', student: st.id, detail: { students: n.n, limit: VIEW_LIMIT[u.role] } })
  }
  const sandboxOnly = (c: Context<Env>) => { const u = c.get('user'); if (!u.sandbox || !demo) throw new Blocked(404, 'not_found', 'Not found.'); return u }

  route('GET /me', async (c) => {
    const u = c.get('user'), [set, ai, x] = await Promise.all([tx(c, settings), aiState(shared, u), tx(c, async (q) => (await q(`SELECT t.name AS team, (SELECT string_agg(name,', ') FROM users l WHERE l.team_id=t.id AND l.role='lead' AND l.active) AS lead FROM teams t WHERE t.id=$1`, [u.team_id]))[0])])
    return c.json({ id: u.id, name: u.name, role: u.role, role_name: ROLE_NAME[u.role], team: x?.team ?? null, lead: x?.lead ?? null, institution: u.institution, sandbox: u.sandbox, pretend: u.pretend, open: u.open, intake: u.intake, can: Object.keys(ACTIONS).filter((k) => may(u.role, k as Action) && (k !== 'approve' || u.role === 'manager' || set.leads)), topics: Object.fromEntries(Object.keys(TOPICS).map((k) => [k, TOPICS[k].label])), fields: FIELDS, programmes: set.programmes, reply: set.reply, ai })
  })
  route('GET /roles', (c) => c.json({ roles: ROLE_NAME, actions: Object.entries(ACTIONS).map(([key, a]) => ({ key, ...a })) }))
  route('PATCH /me', (c) => { throw new Blocked(403, 'role', 'Nobody can change their own role.', { action: 'access.role', detail: { route: 'PATCH /me' } }) })
  route('POST /logout', async (c) => { await db.tx('educrm_system', {}, async (q) => { await q(`DELETE FROM sessions WHERE id=$1`, [c.get('user').session]); await audit(q, 'educrm_system', c.get('who'), { action: 'session.ended' }) }); deleteCookie(c, COOKIE, { path: '/', secure: secureCookies }); return c.json({ ok: true }) })
  route('POST /demo/role', async (c) => {
    const u = sandboxOnly(c), b = z.strictObject({ role: z.enum(['counsellor', 'lead', 'manager']) }).parse(readJson(c))
    await db.tx('educrm_system', {}, async (q) => {
      const [t] = await q(`SELECT id,name,role FROM users WHERE tenant_id=$1 AND role=$2 AND active ORDER BY (name IN ('Ananya Rao','Vikram Sethi')) DESC, (EXISTS (SELECT 1 FROM invites i WHERE i.user_id=users.id)), name LIMIT 1`, [u.tenant_id, b.role]); if (!t) throw new Blocked(409, 'nobody', `Nobody here is a ${ROLE_NAME[b.role]} now. Give somebody that role on the People page.`)
      await q(`DELETE FROM sessions WHERE id=$1`, [u.session])
      await newSession(q, c, u.tenant_id, t.id, u.device)
      await audit(q, 'educrm_system', { ...c.get('who'), id: t.id, name: t.name, role: t.role }, { action: 'session.started', detail: { demo_switch: true } })
    })
    return c.json({ ok: true })
  })
  route('POST /demo/drill', async (c) => {
    const u = sandboxOnly(c)
    await db.tx('educrm_system', {}, async (q) => { await q(`UPDATE tenants SET drill_until=now()+interval '15 seconds' WHERE id=$1`, [u.tenant_id]); await audit(q, 'educrm_system', c.get('who'), { action: 'network.changed', detail: { drill: true } }) })
    return c.json({ seconds: 15, network: DRILL_NET })
  })
  route('GET /demo/target', async (c) => {
    const u = sandboxOnly(c)
    const [t] = await db.tx('educrm_system', {}, (q) => q(`SELECT id FROM students WHERE tenant_id=$1 AND owner_id IS DISTINCT FROM $2 ORDER BY created_at LIMIT 1`, [u.tenant_id, u.id]))
    return c.json({ id: t.id })
  })
  route('POST /demo/student-message', async (c) => {
    const u = sandboxOnly(c), b = z.strictObject({ student: uuid, channel: z.enum(['whatsapp', 'sms', 'email', 'call']), body: text(1000) }).parse(readJson(c))
    await tx(c, (q) => mustSee(c, q, b.student))
    await db.tx('educrm_system', {}, (q) => ingest(q, u.tenant_id, { channel: b.channel, body: b.body, mode: 'simulated', externalId: `sim-${token(9)}`, from: { studentId: b.student } }, visitorWho(u.tenant_id, c.get('who').ip, 'Student simulator')))
    return c.json({ ok: true })
  })

  /** The demo has no telephone line, so it returns an invented conversation that fits the student. */
  route('POST /demo/call', async (c) => { sandboxOnly(c); const b = z.strictObject({ student: uuid }).parse(readJson(c)); return c.json(await tx(c, async (q, log) => { const st = await mustSee(c, q, b.student); await mayOpen(c, q, st); await log({ action: 'copilot.used', student: st.id, detail: { task: 'invented call' } }); return { transcript: inventedCall(await record(q, st, await settings(q))) } })) })

  // ---------- Security centre ----------
  route('GET /security', async (c) => { const u = c.get('user'); return c.json(await tx(c, async (q) => ({
    here: c.get('who').ip, device: u.device,
    devices: await q(`SELECT d.id,d.label,d.kind,d.status,d.enrolled_at,u.name AS enrolled_by,(SELECT max(at) FROM audit_log a WHERE a.device_id=d.id) AS last_seen FROM devices d LEFT JOIN users u ON u.id=d.enrolled_by ORDER BY d.enrolled_at DESC`),
    networks: await q(`SELECT id,label,cidr::text AS cidr,created_at FROM networks ORDER BY created_at`),
    counts: (await q(`SELECT count(*) FILTER (WHERE action='student.viewed')::int AS views, count(*) FILTER (WHERE outcome='blocked')::int AS blocked, count(*) FILTER (WHERE action='export.attempt')::int AS exports, count(*) FILTER (WHERE action IN ('contact.called','contact.messaged'))::int AS contacts FROM audit_log WHERE at>now()-interval '24 hours'`))[0],
  }))) })
  route('GET /audit', async (c) => { const f = z.strictObject({ outcome: z.enum(['allowed', 'blocked']).optional(), before: z.coerce.number().int().positive().optional() }).parse(c.req.query()); return c.json(await tx(c, async (q, log) => { const rows = await q(
    `SELECT a.seq::int AS seq,a.at,a.actor_name,a.actor_role,a.ip,a.action,a.outcome,a.student_id,a.detail - 'ids' AS detail,left(a.hash,12) AS hash,s.name AS student FROM audit_log a LEFT JOIN students s ON s.id=a.student_id WHERE ($1::text IS NULL OR a.outcome=$1) AND ($2::bigint IS NULL OR a.seq<$2) ORDER BY a.seq DESC LIMIT 50`, [f.outcome ?? null, f.before ?? null])
    await disclose(c, q, log, [...new Set(rows.filter((r) => r.student).map((r) => r.student_id as string))], 'access record'); return rows })) })
  route('GET /audit/verify', async (c) => { const u = c.get('user'); return c.json(await db.tx('educrm_system', {}, (q) => verifyChain(q, u.tenant_id))) })
  s.on(['PUT', 'PATCH', 'DELETE'], '/audit/:seq', () => { throw new Blocked(403, 'append_only', 'The access record cannot be changed.', { action: 'audit.tamper' }) })
  route('POST /devices/codes', async (c) => { const u = c.get('user'), b = z.strictObject({ label: text(60), kind: z.enum(['browser', 'connector']).default('browser') }).parse(readJson(c)); return c.json(await tx(c, async (q, log) => { const code = await newCode(q, u.tenant_id, scrub(b.label).clean, u.id, b.kind); await log({ action: 'device.code_created', detail: { label: scrub(b.label).clean } }); return { code } })) })
  route('POST /devices/:id/revoke', async (c) => { const u = c.get('user'); if (c.req.param('id') === u.device) throw new Blocked(400, 'own_device', 'You are using this device. Remove it from another one.'); return c.json(await tx(c, async (q, log) => {
    const [d] = uuid.safeParse(c.req.param('id')).success ? await q(`UPDATE devices SET status='revoked' WHERE id=$1 RETURNING id,label`, [c.req.param('id')]) : []
    if (!d) throw new Blocked(404, 'not_found', 'No such device.')
    await asRole(q, 'educrm_system', 'educrm_app', () => q(`DELETE FROM sessions WHERE device_id=$1`, [d.id]))
    await log({ action: 'device.revoked', detail: { label: d.label } }); return { ok: true }
  })) })
  route('POST /networks', async (c) => { const u = c.get('user'), b = z.strictObject({ label: text(60), cidr: z.union([z.ipv4(), z.cidrv4(), z.ipv6(), z.cidrv6()]) }).parse(readJson(c))
    const bits = Number(b.cidr.split('/')[1] ?? 128)
    if (bits < (b.cidr.includes(':') ? 48 : 20)) throw new Blocked(400, 'too_wide', 'This range is too wide for an office. Use /20 or smaller.')
    return c.json(await tx(c, async (q, log) => { await q(`INSERT INTO networks (tenant_id,label,cidr) VALUES ($1,$2,network($3::inet))`, [u.tenant_id, scrub(b.label).clean, b.cidr]); await log({ action: 'network.changed', detail: { added: scrub(b.label).clean } }); return { ok: true } })) })
  route('DELETE /networks/:id', async (c) => { return c.json(await tx(c, async (q, log) => {
    const [n] = uuid.safeParse(c.req.param('id')).success ? await q(`SELECT id,label,$2::inet <<= cidr AS mine FROM networks WHERE id=$1`, [c.req.param('id'), c.get('who').ip]) : []
    if (!n) throw new Blocked(404, 'not_found', 'No such network.')
    if (n.mine) throw new Blocked(400, 'own_network', 'You are on this network now. Removing it would lock you out.')
    await q(`DELETE FROM networks WHERE id=$1`, [n.id]); await log({ action: 'network.changed', detail: { removed: n.label } }); return { ok: true }
  })) })

  const shared: Shared = { db, clientIp, demo, secureCookies, app, route, limit, body: readJson, tx, system, checkDevice, requireNetwork, newSession, mustSee, mayOpen, settings, record, roster, disclose, sweep: doSweep, forbid: (paths, h) => { for (const p of paths) s.all(p, h) } }
  studentRoutes(shared); teamRoutes(shared); aiRoutes(shared); channelRoutes(shared); setupRoutes(shared)
  const missing = Object.keys(ROUTES).filter((k) => !added.has(k))
  if (missing.length) throw new Error(`Permission lines without a route: ${missing.join(', ')}`)

  app.route('/api/staff', s)
  app.all('/api/*', (c) => c.json({ error: 'not_found', message: 'Not found.' }, 404))
  return app
}
