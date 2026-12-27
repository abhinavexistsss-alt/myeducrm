/** A manager connects real services inside EduCRM. The mail server and the outside services are played here, so no test reaches anyone. */
import { createHmac } from 'node:crypto'
import { Readable } from 'node:stream'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { boot, ten, type Kit } from './kit.js'
import type { Q } from '../server/db.js'
import { post } from '../server/providers.js'
import { table } from '../web/src/table.js'

let kit: Kit, o: Awaited<ReturnType<typeof ten>>, test: Awaited<ReturnType<typeof ten>>, sent: any[] = [], inbox: any[] = [], opened: string[] = []
const sys = <T = any,>(fn: (q: Q) => Promise<T>) => kit.db.tx('educrm_system', {}, fn), me = () => o.people.meera, an = () => o.people.ananya
const MAIL = { via: 'mailbox', keys: { MAIL_SERVICE: 'gmail', MAIL_USER: 'admissions@college.example', MAIL_PASSWORD: 'abcd efgh ijkl mnop', MAIL_NAME: 'Admissions' } }
const card = async (k: string) => (await me().api('GET', '/channels')).json.channels.find((x: any) => x.key === k)
const hit = (path: string, b: unknown, h = {}) => kit.app.request(path, { method: 'POST', body: typeof b === 'string' ? b : JSON.stringify(b), headers: { 'content-type': 'application/json', ...h } })
const web = (answer: (url: string, init: any) => any) => vi.stubGlobal('fetch', async (u: any, i: any = {}) => { const a = await answer(String(u), i); return new Response(JSON.stringify(a.body ?? a), { status: a.status ?? 200 }) })
const mail = (uid: number, from: string, text: string, x: any = {}) => ({ uid, internalDate: new Date(), envelope: { from: [{ address: from, name: x.name ?? '' }], subject: x.subject ?? 'Hello', messageId: `<m${uid}@x>` }, bodyStructure: { type: 'text/plain' }, headers: Buffer.from(x.headers ?? ''), text })
beforeAll(async () => { kit = await boot(); o = await ten(kit); test = await ten(kit); await sys((q) => q(`UPDATE tenants SET test_mode=false WHERE id=$1`, [o.tenant])); vi.stubEnv('PUBLIC_URL', 'https://crm.example')
  post.smtp = async (b: any) => ({ verify: async () => { if (b.pass !== 'abcdefghijklmnop') throw Object.assign(new Error('535 abcd'), { code: 'EAUTH' }) }, sendMail: async (m: any) => { sent.push(m); return { accepted: [m.to] } }, close: () => {} })
  post.imap = async () => ({ mailbox: { uidValidity: 7 }, mailboxOpen: async () => {}, search: async () => inbox.map((m) => m.uid), fetch: async function* (u: number[]) { yield* inbox.filter((m) => u.includes(m.uid)) }, download: async (u: string) => { opened.push(u); return { content: Readable.from([Buffer.from(inbox.find((m) => String(m.uid) === u).text)]) } }, logout: async () => {} })
})
afterEach(() => vi.unstubAllGlobals())

describe('email with an app password', () => {
  it('refuses wrong keys and keeps nothing, and never shows the right ones again', async () => {
    const bad = await me().api('POST', '/channels/email/keys', { ...MAIL, keys: { ...MAIL.keys, MAIL_PASSWORD: 'wrong' } }); expect(bad.status).toBe(409); expect(bad.json.message).toContain('app password'); expect((await card('email')).via).toBe(null)
    expect((await me().api('POST', '/channels/email/keys', MAIL)).json).toMatchObject({ ok: true, account: 'admissions@college.example' })
    const [row] = await sys((q) => q(`SELECT * FROM integrations WHERE tenant_id=$1 AND provider='email'`, [o.tenant])); expect(JSON.stringify(row)).not.toMatch(/abcd|mnop/)
    for (const p of ['/channels', '/audit', '/setup']) expect((await me().api('GET', p)).text).not.toMatch(/abcd efgh|abcdefgh/)
    expect((await an().api('POST', '/channels/email/keys', MAIL)).status).toBe(403); expect((await test.people.meera.api('POST', '/channels/email/keys', MAIL)).status).toBe(409)
  })
  it('opens for counsellors after one real test, and the student’s reply comes back', async () => {
    const plan = await me().api('POST', '/channels/email/test', { to: 'owner@home.example' }); expect(plan.json.plan.to).toBe('owner@home.example'); expect(sent).toHaveLength(0)
    expect((await me().api('POST', '/channels/email/test', { to: 'owner@home.example', confirm: true })).json).toMatchObject({ status: 'accepted', passed: true }); expect(await card('email')).toMatchObject({ live: true, state: 'live' })
    const made = await me().api('POST', '/students', { name: 'Abhi Test', phone: '9811122233', email: 'abhi@home.example', programme: 'MBA Finance', channel: 'walkin', note: 'Wants to know more' }), id = made.json.id
    const r = await me().api('POST', `/students/${id}/messages`, { channel: 'email', body: 'Hello Abhi, the brochure is ready.' }); expect(r.json).toMatchObject({ status: 'accepted', mode: 'live' }); expect(sent.at(-1)).toMatchObject({ to: 'abhi@home.example', from: { address: 'admissions@college.example' } }); expect(r.text).not.toContain('abhi@home')
    inbox = [mail(1, 'bank@private.example', 'Your balance is 5'), mail(2, 'abhi@home.example', 'Can I pay in parts?\n\nOn Mon, Admissions wrote:\n> Hello', { headers: `References: ${sent.at(-1).messageId}` })]
    expect((await me().api('POST', '/channels/gmail/sync')).json.kept).toBe(1); expect(opened).toEqual(['2']) // The bank's email was never opened.
    const said = (await me().api('GET', `/students/${id}`)).json.timeline.find((x: any) => x.channel === 'email' && x.direction === 'in'); expect(said.body).toBe('Can I pay in parts?')
    inbox.push(mail(3, 'mailer-daemon@googlemail.com', 'Address not found', { headers: `References: ${sent.at(-1).messageId}` })); await me().api('POST', '/channels/gmail/sync'); expect((await me().api('GET', `/students/${id}`)).json.timeline.find((x: any) => x.id === r.json.id).delivery.status).toBe('failed')
  })
  it('turns new senders into students only when the manager asks, and never newsletters', async () => {
    inbox = [mail(11, 'new@person.example', 'What is the BBA fee?', { name: 'Nila Rao' }), mail(12, 'offers@shop.example', 'Sale', { headers: 'List-Unsubscribe: <x>' })]; expect((await me().api('POST', '/channels/gmail/sync')).json.kept).toBe(0)
    await me().api('POST', '/channels/email/settings', { enquiries: true }); inbox = inbox.map((m) => ({ ...m, uid: m.uid + 10 })); expect((await me().api('POST', '/channels/gmail/sync')).json.kept).toBe(1); expect((await me().api('GET', '/students?search=Nila')).json.students).toHaveLength(1)
  })
  it('emails an invitation that works once', async () => {
    const p = await me().api('POST', '/people', { name: 'Kiran Das', email: 'kiran@college.example', role: 'counsellor', team_id: o.users[0].team_id, capacity: 20, adds_device: true }); const r = await me().api('POST', `/people/${p.json.id}/invite`, { adds_device: true, email: true })
    expect(r.json.emailed).toBe('kiran@college.example'); expect(sent.at(-1).text).toContain(`https://crm.example/join#${r.json.code}`)
  })
})

describe('the office phone, WhatsApp and video', () => {
  it('sends an SMS through the phone, believes only the service about delivery, and keeps only students’ replies', async () => {
    const calls: any[] = []; let state = 'Sent'; web((u, i) => { calls.push([i.method ?? 'GET', u, i.body && JSON.parse(i.body)]); return u.endsWith('/webhooks') ? [] : { state } })
    expect((await me().api('POST', '/channels/sms/keys', { via: 'android', keys: { SMSGATE_USER: 'U', SMSGATE_PASSWORD: 'P' } })).status).toBe(200); const hooks = calls.filter((x) => x[0] === 'POST'); expect(hooks.map((x) => x[2].event)).toEqual(['sms:received', 'sms:sent', 'sms:delivered', 'sms:failed']); const path = new URL(hooks[0][2].url).pathname
    expect((await me().api('POST', '/channels/sms/test', { to: '9811122233', confirm: true })).json.status).toBe('accepted'); const id = calls.at(-1)[2].id; await hit(path, { event: 'sms:delivered', payload: { messageId: id } }); expect((await card('sms')).live).toBe(true); expect((await card('sms')).test.status).toBe('sent') // It claimed "delivered"; the service said "sent".
    await hit(path, { id: 'e1', event: 'sms:received', payload: { messageId: 'z', sender: '+919811122233', message: 'Call me after 6 pm' } }); await hit(path, { id: 'e2', event: 'sms:received', payload: { messageId: 'y', sender: '+919000000001', message: 'Your OTP is 1' } })
    expect((await sys((q) => q(`SELECT body FROM interactions WHERE tenant_id=$1 AND channel='sms' AND mode='live'`, [o.tenant]))).map((x) => x.body)).toEqual(['Call me after 6 pm']); expect((await hit(`${path}x`, {})).status).toBe(401)
  })
  it('uses the institution’s own Meta secret, and does not lose words in the hello_world template', async () => {
    let body: any; web((_u, i) => { if (i.body) body = JSON.parse(i.body); return { verified_name: 'Test', messages: [{ id: 'wamid.1' }] } }); expect((await me().api('POST', '/channels/whatsapp/keys', { via: 'meta', keys: { WHATSAPP_PHONE_NUMBER_ID: '555', WHATSAPP_ACCESS_TOKEN: 'tok', WHATSAPP_APP_SECRET: 'shh' } })).status).toBe(200)
    expect((await me().api('POST', '/channels/whatsapp/test', { to: '9811122233', confirm: true })).json.status).toBe('accepted'); expect(body.template).toEqual({ name: 'hello_world', language: { code: 'en_US' } })
    const c = await card('whatsapp'), path = new URL(c.hook).pathname; expect(await (await kit.app.request(`${path}?hub.verify_token=${c.verify}&hub.challenge=42`)).text()).toBe('42')
    const say = (value: any, secret = 'shh') => { const raw = JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: '555' }, ...value } }] }] }); return hit(path, raw, { 'x-hub-signature-256': `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}` }) }
    expect((await say({}, 'other')).status).toBe(401); await say({ statuses: [{ id: 'wamid.1', status: 'delivered' }] }); expect((await card('whatsapp')).live).toBe(true)
    const id = (await me().api('GET', '/students?search=Abhi')).json.students[0].id, r = await me().api('POST', `/students/${id}/messages`, { channel: 'whatsapp', body: 'Hello' }); expect(r.json).toMatchObject({ status: 'failed' }); expect(r.json.error).toContain('only for testing')
    await say({ messages: [{ id: 'in1', from: '919811122233', type: 'text', text: { body: 'Hi, is there a hostel?' } }], contacts: [{ wa_id: '919811122233', profile: { name: 'Abhi' } }] }); expect((await me().api('POST', `/students/${id}/messages`, { channel: 'whatsapp', body: 'Yes, there is.' })).json.status).toBe('accepted'); expect(body.text.body).toBe('Yes, there is.')
  })
  it('opens a private video room and sends the link by email', async () => {
    expect((await me().api('POST', '/channels/video/keys', { via: 'jitsi', keys: {} })).status).toBe(200); expect((await me().api('POST', '/channels/video/test', { confirm: true })).json.passed).toBe(true)
    const id = (await me().api('GET', '/students?search=Abhi')).json.students[0].id; expect((await me().api('POST', `/students/${id}/messages`, { channel: 'video', body: 'Let us talk' })).json.status).toBe('accepted'); expect(sent.at(-1).text).toMatch(/https:\/\/meet\.jit\.si\/admissions-[0-9a-f]{24}/)
  })
  it('erases the keys when a service is disconnected', async () => { await me().api('DELETE', '/channels/sms'); const [r] = await sys((q) => q(`SELECT keys,via,live FROM integrations WHERE tenant_id=$1 AND provider='sms'`, [o.tenant])); expect(r).toEqual({ keys: null, via: null, live: false }) })
})

describe('where students come from', () => {
  it('takes a form, a Google Form and an advert at one address, and joins the same person', async () => {
    const path = (await me().api('GET', '/channels')).json.leads.path
    expect((await (await hit(`${path}?from=Google form`, { 'Full Name': 'Tara Sen', 'Mobile number (10 digits)': '98111 22299', 'Which course?': 'BBA', 'Your question': 'What is the fee?' })).json()).created).toBe(true)
    expect((await (await hit(path, 'name=Tara+Sen&phone=9811122299&message=Hello+again', { 'content-type': 'application/x-www-form-urlencoded' })).json()).created).toBe(false); expect((await hit(path, { name: 'No contact' })).status).toBe(400); expect((await hit(`${path}x`, { name: 'A', phone: '9811122298' })).status).toBe(401)
    expect((await me().api('GET', '/students?search=Tara')).json.students[0]).toMatchObject({ source: 'Google form', programme: 'BBA' })
    await me().api('POST', '/channels/leads/address'); expect((await hit(path, { name: 'A', phone: '9811122298' })).status).toBe(401)
  })
  it('brings in a list, says which rows failed, and only for a manager of a real institution', async () => {
    const rows = [{ name: 'Row One', phone: '9811100001' }, { name: '', phone: '9811100002' }, { name: 'Row Three', phone: '12' }, { name: 'Tara Sen', phone: '9811122299' }], r = await me().api('POST', '/students/import', { source: 'Old CRM', rows }); expect(r.json).toEqual({ created: 1, joined: 1, bad: [1, 2] })
    expect((await an().api('POST', '/students/import', { rows })).status).toBe(403); expect((await test.people.meera.api('POST', '/students/import', { rows })).status).toBe(409)
    expect(table('Name,Note\n"Rao, A","said ""yes"""\n\n')).toEqual([['Name', 'Note'], ['Rao, A', 'said "yes"']]); expect(table('a\tb\n1\t2')).toEqual([['a', 'b'], ['1', '2']])
  })
})

describe('advice leads to the exact students', () => {
  it('counts the link from the same list that opens, inside what the person may see', async () => {
    const f = (await me().api('POST', '/team/ask', { ask: 'Who needs help first?', quick: true })).json, w = (await me().api('POST', '/copilot/where', { lines: f.list.map((x: any) => x.text) })).json.lines; expect(w.length).toBeGreaterThan(0)
    for (const [x] of w) { expect(x.to).toMatch(/owner=/); expect((await me().api('GET', `/${x.to.replace(/&name=[^&]*/, '')}`)).json.total).toBe(Number(x.label.match(/(\d+) student/)[1])) }
    const other = (await me().api('GET', `/students?owner=${o.users.find((u: any) => u.name.startsWith('Farhan'))!.id}`)).json.students[0], own = (await an().api('GET', '/queue')).json.students[0]
    expect((await an().api('POST', '/copilot/where', { lines: [`Call ${own.name} first`] })).json.lines[0][0]).toEqual({ label: `Open ${own.name}`, to: `student/${own.id}` }); expect(JSON.stringify((await an().api('POST', '/copilot/where', { lines: [other.name] })).json)).not.toContain(other.id)
  })
})
