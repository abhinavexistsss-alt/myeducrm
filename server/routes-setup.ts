/** From an empty server to a working admissions office: the institution, its people and teams, and the check before it opens. */
import { z } from 'zod'
import { audit } from './audit.js'
import { hashPassword, seal, sha256, token } from './crypto.js'
import type { Q, Row } from './db.js'
import { lines } from './deliver.js'
import { allocate } from './gateway.js'
import { Blocked, Jwk, text, uuid, type C, type Shared } from './http.js'
import { STALL } from './next.js'
import { aiState } from './office-ai.js'
import { maskPhone, normaliseEmail, normalisePhone, scrub } from './privacy.js'
import { ROLE_NAME, type Role } from './roles.js'
import { readable, seedTenant } from './seed.js'
import { mailOut } from './routes-channels.js'

const Password = z.string().min(10, 'Use at least 10 characters.').max(200)
const weak = (pw: string, name: string, email: string) => { const p = pw.toLowerCase(); if (new Set(p).size < 5 || [...name.toLowerCase().split(' '), email.split('@')[0]].some((w) => w.length > 3 && p.includes(w)) || /^(password|qwerty|12345)/.test(p)) throw new Blocked(400, 'password', 'Choose a password that is harder to guess, without your name in it.') }
const Courses = z.array(text(60)).max(40), Name = text(80)

export function setupRoutes(k: Shared) {
  const { app, route, system, body, limit, db } = k
  // ---------- Before anyone can sign in ----------
  app.get('/api/here', async (c) => { await limit(`here:${k.clientIp(c)}`, 60, 60); return c.json({ ip: k.clientIp(c) }) })
  /** Creates one institution. The one-time code comes from whoever runs the server, so a stranger cannot open one. */
  app.post('/api/setup/begin', async (c) => {
    const ip = k.clientIp(c); await limit(`setup:${ip}`, 10, 600)
    const b = z.strictObject({ code: text(30), institution: Name, city: z.string().trim().max(60).default(''), name: Name, email: z.string().max(120), password: Password, publicKey: Jwk, network: text(60).default('Admissions office') }).parse(body(c)), email = normaliseEmail(b.email)
    if (!email) throw new Blocked(400, 'email', 'Enter a complete email address.')
    weak(b.password, b.name, email); const hash = await hashPassword(b.password)
    return db.tx('educrm_system', {}, async (q) => {
      const [ok] = await q(`UPDATE setup_codes SET used_at=now() WHERE code_hash=$1 AND used_at IS NULL AND expires_at>now() RETURNING code_hash`, [sha256(b.code.toUpperCase())])
      if (!ok) throw new Blocked(403, 'code', 'This setup code is wrong, used or expired. Ask whoever runs the server for a new one.')
      const [t] = await q(`INSERT INTO tenants (name,is_sandbox,intake_key,city) VALUES ($1,false,$2,$3) RETURNING id`, [b.institution, token(12), b.city])
      const [u] = await q(`INSERT INTO users (tenant_id,email,name,role,capacity,programmes,password_hash) VALUES ($1,$2,$3,'manager',0,'{}',$4) RETURNING id`, [t.id, email, b.name, hash])
      await q(`INSERT INTO networks (tenant_id,label,cidr) VALUES ($1,$2,$3::inet::cidr)`, [t.id, b.network, ip])
      const [d] = await q(`INSERT INTO devices (tenant_id,label,public_key,enrolled_by) VALUES ($1,$2,$3,$4) RETURNING id`, [t.id, `${b.name.split(' ')[0]}’s computer`, JSON.stringify(b.publicKey), u.id])
      await q(`UPDATE setup_codes SET tenant_id=$2 WHERE code_hash=$1`, [ok.code_hash, t.id])
      await k.newSession(q, c, t.id, u.id, d.id)
      await audit(q, 'educrm_system', { tenant: t.id, id: u.id, name: b.name, role: 'manager', device: d.id, ip }, { action: 'setup.changed', detail: { created: b.institution } })
      return c.json({ device: d.id })
    })
  })
  /** A test institution with invented students and ten accounts. The same one-time setup code allows it, and this server makes it, so that this server's own key seals the contacts. */
  app.post('/api/setup/test-institution', async (c) => {
    const ip = k.clientIp(c); await limit(`setup:${ip}`, 10, 600); const b = z.strictObject({ code: text(30), institution: Name }).parse(body(c))
    return db.tx('educrm_system', {}, async (q) => {
      const [ok] = await q(`UPDATE setup_codes SET used_at=now() WHERE code_hash=$1 AND used_at IS NULL AND expires_at>now() RETURNING code_hash`, [sha256(b.code.toUpperCase())])
      if (!ok) throw new Blocked(403, 'code', 'This setup code is wrong, used or expired.')
      const passwords: Record<string, string> = {}, t = await seedTenant(q, { sandbox: false, test: true, name: b.institution, passwords })
      await q(`UPDATE tenants SET auto_open=true WHERE id=$1`, [t.tenant]); await q(`INSERT INTO networks (tenant_id,label,cidr) VALUES ($1,'Your network',$2::inet::cidr)`, [t.tenant, ip])
      return c.json({ tenant: t.tenant, people: t.users.map((u: any) => ({ name: u.name, role: u.role, email: u.email, password: passwords[u.email] })) })
    })
  })
  const onNetwork = `EXISTS (SELECT 1 FROM networks n JOIN tenants t ON t.id=n.tenant_id WHERE n.tenant_id=i.tenant_id AND $2::inet <<= n.cidr AND (t.drill_until IS NULL OR t.drill_until<now()))`
  /** An invited person chooses their own password. The manager never learns it. The code works once, and only in the office. */
  app.post('/api/join', async (c) => {
    const ip = k.clientIp(c); await limit(`join:${ip}`, 20, 600)
    const b = z.strictObject({ code: text(30), password: Password, publicKey: Jwk.optional() }).parse(body(c)), code = sha256(b.code.toUpperCase())
    const [i] = await db.tx('educrm_system', {}, (q) => q(`SELECT i.id,i.tenant_id,i.adds_device,u.id AS user_id,u.name,u.email,u.role FROM invites i JOIN users u ON u.id=i.user_id WHERE i.code_hash=$1 AND i.used_at IS NULL AND i.expires_at>now() AND u.active AND ${onNetwork}`, [code, ip]))
    if (!i) throw new Blocked(403, 'code', 'This invitation is wrong, used, expired, or you are not on the office network.')
    weak(b.password, i.name, i.email)
    let device: string | null = null
    if (i.adds_device) { if (!b.publicKey) throw new Blocked(400, 'invalid', 'This browser did not create a key.') } else { const d = await k.checkDevice(c); k.requireNetwork(d); if (d.tenant_id !== i.tenant_id || d.kind !== 'browser') throw new Blocked(403, 'device_unknown', 'Use a computer that is already registered, or ask for an invitation that adds this one.'); device = d.id }
    const hash = await hashPassword(b.password)
    return db.tx('educrm_system', {}, async (q) => {
      const [used] = await q(`UPDATE invites SET used_at=now() WHERE id=$1 AND used_at IS NULL RETURNING id`, [i.id]); if (!used) throw new Blocked(403, 'code', 'This invitation was already used.')
      if (!device) device = (await q(`INSERT INTO devices (tenant_id,label,public_key,enrolled_by) SELECT $1,$2,$3,created_by FROM invites WHERE id=$4 RETURNING id`, [i.tenant_id, `${i.name.split(' ')[0]}’s computer`, JSON.stringify(b.publicKey), i.id]))[0].id as string
      await q(`UPDATE users SET password_hash=$2, failed_logins=0, locked_until=NULL WHERE id=$1`, [i.user_id, hash]); await q(`DELETE FROM sessions WHERE user_id=$1`, [i.user_id])
      await k.newSession(q, c, i.tenant_id, i.user_id, device)
      await audit(q, 'educrm_system', { tenant: i.tenant_id, id: i.user_id, name: i.name, role: i.role, device, ip }, { action: 'session.started', detail: { joined: true } })
      return c.json({ device, name: i.name, role: ROLE_NAME[i.role as Role] })
    })
  })

  // ---------- People and teams ----------
  const PEOPLE = `SELECT u.id,u.name,u.email,u.role,u.team_id,t.name AS team,u.capacity,u.accepting,u.programmes,u.phone_masked AS phone,u.active,(u.password_hash IS NOT NULL OR (EXISTS (SELECT 1 FROM tenants x WHERE x.id=u.tenant_id AND x.is_sandbox) AND NOT EXISTS (SELECT 1 FROM invites i WHERE i.user_id=u.id))) AS joined,
    (SELECT count(*)::int FROM students s WHERE s.owner_id=u.id AND s.stage NOT IN ('enrolled','lost')) AS load,(SELECT max(last_seen_at) FROM sessions x WHERE x.user_id=u.id) AS seen,
    (SELECT max(expires_at) FROM invites i WHERE i.user_id=u.id AND i.used_at IS NULL AND i.expires_at>now()) AS invited FROM users u LEFT JOIN teams t ON t.id=u.team_id WHERE u.tenant_id=$1`
  const teamsOf = (q: Q, tenant: string) => q(`SELECT t.id,t.name,t.programmes,(SELECT count(*)::int FROM users WHERE team_id=t.id AND role='counsellor' AND active) AS counsellors,(SELECT string_agg(name,', ') FROM users WHERE team_id=t.id AND role='lead' AND active) AS lead FROM teams t WHERE t.tenant_id=$1 ORDER BY t.name`, [tenant])
  const invite = async (q: Q, tenant: string, user: string, by: string, adds: boolean) => {
    const code = readable(4); await q(`UPDATE invites SET used_at=now() WHERE user_id=$1 AND used_at IS NULL`, [user])
    await q(`INSERT INTO invites (tenant_id,user_id,code_hash,adds_device,created_by,expires_at) VALUES ($1,$2,$3,$4,$5,now()+interval '2 days')`, [tenant, user, sha256(code), adds, by]); return code
  }
  const myTeam = async (q: Q, tenant: string, id: string | null | undefined) => { if (!id) return null; const [t] = await q(`SELECT id FROM teams WHERE id=$1 AND tenant_id=$2`, [id, tenant]); if (!t) throw new Blocked(400, 'team', 'Choose one of your teams.'); return t.id as string }
  const phoneOf = (tenant: string, user: string, raw: string) => { if (!raw) return [null, null]; const p = normalisePhone(raw); if (!p) throw new Blocked(400, 'phone', 'Enter a 10-digit mobile number.'); return [seal(p, `${tenant}:${user}:staff`), maskPhone(p)] }
  route('GET /people', async (c) => { const u = c.get('user'); return c.json(await system(c, async (q) => ({ people: await q(`${PEOPLE} ORDER BY u.active DESC, array_position(ARRAY['manager','lead','counsellor'],u.role), t.name NULLS FIRST, u.name`, [u.tenant_id]), teams: await teamsOf(q, u.tenant_id) }))) })
  route('POST /people', async (c) => {
    const u = c.get('user'), b = z.strictObject({ name: Name, email: z.string().max(120), role: z.enum(['counsellor', 'lead', 'manager']), team_id: uuid.nullable().optional(), capacity: z.number().int().min(1).max(500).default(60), programmes: Courses.default([]), phone: z.string().max(20).default(''), adds_device: z.boolean().default(true) }).parse(body(c)), email = normaliseEmail(b.email)
    if (!email) throw new Blocked(400, 'email', 'Enter a complete email address.')
    if (b.role !== 'manager' && !b.team_id) throw new Blocked(400, 'team', `Choose a team for this ${ROLE_NAME[b.role].toLowerCase()}.`)
    return c.json(await system(c, async (q, log) => {
      const team = b.role === 'manager' ? null : await myTeam(q, u.tenant_id, b.team_id)
      const [p] = await q(`INSERT INTO users (tenant_id,team_id,email,name,role,capacity,programmes) SELECT $1,$2,$3,$4,$5,$6,$7 WHERE NOT EXISTS (SELECT 1 FROM users WHERE tenant_id=$1 AND email=$3) RETURNING id`, [u.tenant_id, team, email, b.name, b.role, b.role === 'counsellor' ? b.capacity : 0, b.role === 'counsellor' ? b.programmes : []])
      if (!p) throw new Blocked(409, 'exists', 'Someone here already uses this email address.')
      const [sealed, masked] = phoneOf(u.tenant_id, p.id, b.phone); if (sealed) await q(`UPDATE users SET phone_sealed=$2, phone_masked=$3 WHERE id=$1`, [p.id, sealed, masked])
      await log({ action: 'people.changed', detail: { invited: b.name, role: b.role } }); return { id: p.id, code: await invite(q, u.tenant_id, p.id, u.id, b.adds_device) }
    }))
  })
  const person = async (q: Q, tenant: string, id: string | undefined) => { const [p] = uuid.safeParse(id).success ? await q(`SELECT * FROM users WHERE id=$1 AND tenant_id=$2 FOR UPDATE`, [id, tenant]) : []; if (!p) throw new Blocked(404, 'not_found', 'No such person here.'); return p }
  route('PATCH /people/:id', async (c) => {
    // A counsellor can become a Team Lead, and back. Nobody becomes a manager this way: that takes an invitation of its own.
    const u = c.get('user'), b = z.strictObject({ name: Name.optional(), role: z.enum(['counsellor', 'lead']).optional(), team_id: uuid.optional(), capacity: z.number().int().min(1).max(500).optional(), programmes: Courses.optional(), phone: z.string().max(20).optional(), active: z.boolean().optional(), share_out: z.literal(true).optional() }).parse(body(c))
    return c.json(await system(c, async (q, log) => {
      const p = await person(q, u.tenant_id, c.req.param('id')); let moved = 0, waiting = 0
      if (b.role && b.role !== p.role) {
        if (p.role === 'manager' || p.id === u.id) throw new Blocked(400, 'role', 'A manager’s role cannot be changed here.')
        const mine = b.role === 'lead' ? await q(`SELECT id,programme FROM students WHERE owner_id=$1 AND stage NOT IN ('enrolled','lost') ORDER BY id FOR UPDATE`, [p.id]) : []
        if (mine.length && !b.share_out) throw new Blocked(409, 'has_students', `A Team Lead has no students of their own. ${p.name.split(' ')[0]} looks after ${mine.length} now. They will be shared out among the other counsellors.`, undefined, { students: mine.length })
        // The new role takes a new sign-in, so nothing opened with the old one stays open.
        await q(`UPDATE users SET role=$2, capacity=$3, programmes=CASE WHEN $2='lead' THEN '{}' ELSE programmes END, accepting=true WHERE id=$1`, [p.id, b.role, b.role === 'lead' ? 0 : b.capacity ?? 60]); await q(`DELETE FROM sessions WHERE user_id=$1`, [p.id]); p.role = b.role
        for (const s of mine) { const a = await allocate(q, u.tenant_id, s.programme ?? ''); if (a.owner) moved++; else waiting++; await q(`UPDATE students SET owner_id=$2, team_id=CASE WHEN $2::uuid IS NULL THEN NULL ELSE team_id END, allocation_reason=$3 WHERE id=$1`, [s.id, a.owner, `${p.name.split(' ')[0]} is a Team Lead now. ${a.reason}`]) }
      }
      if (b.active === false) {
        if (p.id === u.id) throw new Blocked(400, 'self', 'You cannot close your own account. Another manager must do it.')
        const mine = await q(`SELECT id,programme FROM students WHERE owner_id=$1 AND stage NOT IN ('enrolled','lost') ORDER BY id FOR UPDATE`, [p.id])
        if (mine.length && !b.share_out) throw new Blocked(409, 'has_students', `${p.name.split(' ')[0]} still looks after ${mine.length} ${mine.length === 1 ? 'student' : 'students'}. They will be shared out among the other counsellors.`, undefined, { students: mine.length })
        await q(`UPDATE users SET active=false, accepting=false, password_hash=NULL WHERE id=$1`, [p.id]); await q(`DELETE FROM sessions WHERE user_id=$1`, [p.id]); await q(`UPDATE invites SET used_at=now() WHERE user_id=$1 AND used_at IS NULL`, [p.id])
        for (const s of mine) { const a = await allocate(q, u.tenant_id, s.programme ?? ''); if (a.owner) moved++; else waiting++; await q(`UPDATE students SET owner_id=$2, team_id=CASE WHEN $2::uuid IS NULL THEN NULL ELSE team_id END, allocation_reason=$3 WHERE id=$1`, [s.id, a.owner, `${p.name.split(' ')[0]} left. ${a.reason}`]) }
      } else if (b.active && !p.active) await q(`UPDATE users SET active=true, accepting=true WHERE id=$1`, [p.id])
      if (b.team_id && p.role !== 'manager') { const t = await myTeam(q, u.tenant_id, b.team_id); await q(`UPDATE users SET team_id=$2 WHERE id=$1`, [p.id, t]); if (p.role === 'counsellor') await q(`UPDATE students SET team_id=$2 WHERE owner_id=$1`, [p.id, t]) } // The students go with their counsellor.
      if (b.phone !== undefined) await q(`UPDATE users SET phone_sealed=$2, phone_masked=$3 WHERE id=$1`, [p.id, ...phoneOf(u.tenant_id, p.id, b.phone)])
      await q(`UPDATE users SET name=coalesce($2,name), capacity=CASE WHEN role='counsellor' THEN coalesce($3,capacity) ELSE capacity END, programmes=CASE WHEN role='counsellor' THEN coalesce($4,programmes) ELSE programmes END WHERE id=$1`, [p.id, b.name ?? null, b.capacity ?? null, b.programmes ?? null])
      await log({ action: 'people.changed', detail: { person: p.name, fields: Object.keys(b).filter((x) => x !== 'share_out'), ...(moved || waiting ? { shared_out: moved, waiting } : {}) } }); return { ok: true, moved, waiting }
    }))
  })
  /** A new invitation ends the old password and every open session at once. */
  route('POST /people/:id/invite', async (c) => { const u = c.get('user'), b = z.strictObject({ adds_device: z.boolean().default(false), email: z.literal(true).optional() }).parse(body(c)); if (b.email) await limit(`invite:${u.tenant_id}`, 30, 3600); const made = await system(c, async (q, log) => {
    const p = await person(q, u.tenant_id, c.req.param('id')); if (p.id === u.id) throw new Blocked(400, 'self', 'Another manager must reset your sign-in, so that nobody at your desk can take over the account.'); if (!p.active) throw new Blocked(400, 'closed', 'This account is closed. Open it first.')
    await q(`UPDATE users SET password_hash=NULL WHERE id=$1`, [p.id]); await q(`DELETE FROM sessions WHERE user_id=$1`, [p.id]); await log({ action: 'people.changed', detail: { reset: p.name, ...(b.email ? { emailed: true } : {}) } }); return { code: await invite(q, u.tenant_id, p.id, u.id, b.adds_device), to: p.email as string, name: String(p.name).split(' ')[0] }
  })
    if (!b.email) return c.json({ code: made.code })
    if (u.sandbox) return c.json({ code: made.code, emailed: made.to, simulated: true }) // A practice office never writes to a real inbox.
    await mailOut(k, u.tenant_id, made.to, `Your invitation to ${u.institution} on EduCRM`, `Hello ${made.name},\n\n${u.name} has invited you to ${u.institution} on EduCRM.\n\nOpen this link at the office and choose a password:\n${(process.env.PUBLIC_URL ?? '').replace(/\/+$/, '')}/join#${made.code}\n\nThe link works once, for two days, and only on the office network.`)
    return c.json({ code: made.code, emailed: made.to }) })
  const Team = z.strictObject({ name: Name.optional(), programmes: Courses.optional() })
  route('POST /teams', async (c) => { const u = c.get('user'), b = Team.required({ name: true }).parse(body(c)); return c.json(await system(c, async (q, log) => { const [t] = await q(`INSERT INTO teams (tenant_id,name,programmes) SELECT $1,$2,$3 WHERE NOT EXISTS (SELECT 1 FROM teams WHERE tenant_id=$1 AND lower(name)=lower($2)) RETURNING id`, [u.tenant_id, b.name, b.programmes ?? []]); if (!t) throw new Blocked(409, 'exists', 'There is already a team with this name.'); await log({ action: 'people.changed', detail: { team: b.name } }); return { id: t.id } })) })
  route('PATCH /teams/:id', async (c) => { const u = c.get('user'), b = Team.parse(body(c)); return c.json(await system(c, async (q, log) => { const id = await myTeam(q, u.tenant_id, uuid.parse(c.req.param('id'))); await q(`UPDATE teams SET name=coalesce($2,name), programmes=coalesce($3,programmes) WHERE id=$1`, [id, b.name ?? null, b.programmes ?? null]); await log({ action: 'people.changed', detail: { team: b.name ?? id, fields: Object.keys(b) } }); return { ok: true } })) })

  // ---------- The ten steps ----------
  const steps = async (c: C) => {
    const u = c.get('user'), ai = await aiState(k, u)
    return system(c, async (q) => {
      const [t] = await q(`SELECT name,city,programmes,stall,reply_minutes,leads_approve,device_ai,serves_demo,allocation_set,channels_set,activated_at,rules_off FROM tenants WHERE id=$1`, [u.tenant_id]), teams = await teamsOf(q, u.tenant_id), people = (await q(PEOPLE, [u.tenant_id])).filter((p) => p.active)
      const [n] = await q(`SELECT (SELECT count(*)::int FROM networks WHERE tenant_id=$1) AS networks,(SELECT count(*)::int FROM devices WHERE tenant_id=$1 AND status='active' AND kind='browser') AS devices`, [u.tenant_id]), at = await lines(q, u.tenant_id, u.pretend), live = at.filter((l) => l.state === 'live' && !['webchat', 'walkin'].includes(l.channel))
      const cs = people.filter((p) => p.role === 'counsellor'), joined = cs.filter((p) => p.joined).length, room = cs.filter((p) => p.accepting).reduce((s, p) => s + p.capacity, 0), headless = teams.filter((x) => !x.lead).map((x) => x.name), test = ai.test?.ok && ai.test.model === ai.model, many = (x: number, one: string, more = `${one}s`) => `${x} ${x === 1 ? one : more}`
      const list = [
        { key: 'details', name: 'Institution details', why: 'Students see this name on the enquiry page.', after: 'The enquiry page and messages carry your name.', done: !!t.name && !!t.city, now: [t.name, t.city].filter(Boolean).join(', ') || 'Not filled in' },
        { key: 'manager', name: 'Manager account', why: 'One person must be responsible for people, security and connections.', after: 'You can invite everybody else. Add a second manager, so that somebody can reset your sign-in.', done: true, now: many(people.filter((p) => p.role === 'manager').length, 'manager') },
        { key: 'teams', name: 'Teams and Team Leads', why: 'A Team Lead sees one team only, and helps when work is late.', after: 'Late work and requests for help reach the right person.', done: teams.length > 0 && !headless.length, now: !teams.length ? 'No team yet' : headless.length ? `${headless.join(', ')} ${headless.length === 1 ? 'has' : 'have'} no Team Lead` : `${many(teams.length, 'team')}, each with a lead` },
        { key: 'counsellors', name: 'Counsellor accounts', why: 'Every student belongs to one counsellor.', after: 'Each person chooses their own password with a one-time code.', done: joined > 0, now: cs.length ? `${joined} of ${cs.length} have joined` : 'Nobody invited yet' },
        { key: 'programmes', name: 'Programmes and steps', why: 'Programmes decide who receives a student. The limits decide when a student has gone quiet.', after: 'New enquiries offer these programmes.', done: t.programmes.length > 0, now: t.programmes.length ? many(t.programmes.length, 'programme') : 'No programme yet' },
        { key: 'access', name: 'Networks and devices', why: 'Student records open only on registered computers in your office.', after: 'Any other computer or network is refused, and the attempt is recorded.', done: n.networks > 0 && n.devices > 0, now: `${many(n.networks, 'network')}, ${many(n.devices, 'computer')}` },
        { key: 'ai', name: 'Local AI', why: 'The model reads notes on your own computer, so nothing goes to an outside AI service.', after: 'Counsellors get summaries and drafts, which they approve.', done: !!test && ai.connected, now: ai.connected ? (test ? `${ai.label} passed its test in ${(ai.test!.ms / 1000).toFixed(1)} seconds` : 'Connected. Run the test.') : ai.needs ?? 'Not connected' },
        { key: 'channels', name: 'WhatsApp, email, calls and SMS', why: 'Counsellors contact students without ever seeing a number.', after: 'Messages go out through your own accounts and show their real delivery status.', done: u.pretend || live.length > 0 || t.channels_set, now: u.pretend ? 'Simulated, because the students are invented' : live.length ? `${many(live.length, 'service')} live` : t.channels_set ? 'Starting with web chat and the front desk only' : 'Nothing connected yet' },
        { key: 'allocation', name: 'Sharing out and capacity', why: 'New students go to the counsellor who handles the programme and has the most room.', after: 'When everybody is full, students wait on a list that counsellors and Team Leads can see.', done: t.allocation_set && room > 0, now: cs.length ? `Room for ${room} students in all` : 'Needs counsellors first' },
      ]
      const left = list.filter((s) => !s.done)
      return { steps: [...list, { key: 'ready', name: 'Final check and opening', why: 'This confirms that everything above works before a student can write to you.', after: 'The enquiry page opens and new students are shared out.', done: !!t.activated_at, now: t.activated_at ? 'Open' : left.length ? `${many(left.length, 'step')} left` : 'Ready to open' }], open: !!t.activated_at, ready: !left.length, left: left.map((s) => s.name), settings: { ...t, stall: { ...STALL, ...t.stall }, share: !t.rules_off.includes('assign') }, teams, people, intake: u.intake }
    })
  }
  route('GET /setup', async (c) => c.json(await steps(c)))
  route('PATCH /setup', async (c) => {
    const u = c.get('user'), days = z.number().int().min(1).max(120), b = z.strictObject({ name: Name.optional(), city: z.string().trim().max(60).optional(), programmes: Courses.optional(), stall: z.partialRecord(z.enum(Object.keys(STALL) as [string, ...string[]]), days).optional(), reply_minutes: z.number().int().min(5).max(2880).optional(), leads_approve: z.boolean().optional(), device_ai: z.boolean().optional(), serves_demo: z.boolean().optional(), share: z.boolean().optional(), allocation_set: z.literal(true).optional(), channels_set: z.boolean().optional() }).parse(body(c))
    if (u.sandbox && (b.name !== undefined || b.serves_demo !== undefined)) throw new Blocked(409, 'practice', 'This cannot be changed in the practice office.')
    return c.json(await system(c, async (q, log) => {
      const { share, stall, programmes, name, city, ...plain } = b, set: Row = { ...plain, ...(name && { name: scrub(name).clean }), ...(city !== undefined && { city: scrub(city).clean }), ...(programmes && { programmes: [...new Set(programmes.map((p) => scrub(p).clean))] }), ...(stall && { stall: JSON.stringify(stall) }) }, cols = Object.keys(set)
      if (cols.length) await q(`UPDATE tenants SET ${cols.map((x, i) => `${x}=$${i + 2}`).join(',')} WHERE id=$1`, [u.tenant_id, ...Object.values(set)])
      if (share !== undefined) await q(`UPDATE tenants SET rules_off=CASE WHEN $2 THEN array_remove(rules_off,'assign') ELSE array_append(array_remove(rules_off,'assign'),'assign') END WHERE id=$1`, [u.tenant_id, share])
      await log({ action: 'setup.changed', detail: { fields: Object.keys(b) } }); return { ok: true }
    }))
  })
  route('POST /setup/activate', async (c) => {
    const s = await steps(c); if (s.open) return c.json({ ok: true })
    if (!s.ready) throw new Blocked(409, 'not_ready', `Finish these first: ${s.left.join(', ')}.`)
    return c.json(await system(c, async (q, log) => { await q(`UPDATE tenants SET activated_at=now() WHERE id=$1 AND activated_at IS NULL`, [c.get('user').tenant_id]); await log({ action: 'setup.changed', detail: { opened: true } }); return { ok: true } }))
  })
}
