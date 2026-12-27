/**
 * The outside services. Each one says what it needs, checks itself, and sends.
 * An institution's own keys are sealed in the database and are readable only inside `withKeys`. The server's environment is the other source, for one institution.
 * "accepted" means the service took the message. It never means that the student received it: that comes later, from the service itself.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import type { Row } from './db.js'
import { randomBytes } from 'node:crypto'
import { scrub } from './privacy.js'

export type Status = 'queued' | 'unsure' | 'accepted' | 'sent' | 'delivered' | 'read' | 'failed' | 'simulated'
export interface Outgoing { id: string; to: string; name: string; text: string; subject?: string; free: boolean; agent?: string | null; thread?: string | null; settings: Row; secret?: string | null; account?: string | null; hook: string }
export interface Result { status: Status; refs: string[]; thread?: string | null; shown?: string; next: string }
/** One thing the manager types in. A secret is never sent back to any browser. */
export interface Asked { key: string; label: string; hint?: string; secret?: true; optional?: true; choices?: [string, string][] }
export interface Provider { id: string; asks: Asked[]; ready?: (hook: string) => Promise<void>; name: string; channel: 'whatsapp' | 'email' | 'call' | 'sms' | 'video'; env: string[]; account: () => string | null; check: (row: Row, secret: string | null) => Promise<{ account?: string }>; send: (o: Outgoing) => Promise<Result>; hook: string | null; confirms: string }
/** A reason a person can act on. A service may repeat the full number in its own words, so every reason passes the contact filter. */
export class ProviderError extends Error { constructor(message: string, public unsure = false) { super(scrub(message).clean) } }

const keys = new AsyncLocalStorage<Record<string, string>>()
export const withKeys = <T>(k: Record<string, string> | null | undefined, fn: () => Promise<T>) => (k ? keys.run(k, fn) : fn())
/** With an institution's own keys at hand, the server's environment is never mixed in. */
const env = (k: string) => { const own = keys.getStore(); return (own ? own[k] : process.env[k])?.trim() || '' }
export const missing = (p: Provider) => p.env.filter((k) => !env(k))
const call = async (what: string, url: string, init: RequestInit, sending = false): Promise<any> => {
  let r: Response
  try { r = await fetch(url, { ...init, signal: AbortSignal.timeout(12_000), redirect: 'error' }) } catch { throw new ProviderError(sending ? `${what} did not answer in time, so it is not known whether this went out. Check in ${what} before you send it again.` : `${what} did not answer. Try again in a minute.`, sending) }
  const t = await r.text(); let j: any = null; try { j = JSON.parse(t) } catch { /* Not JSON. */ }
  if (r.status === 401 || r.status === 403) throw new ProviderError(`${what} refused the credentials. The manager must check them.`)
  if (r.status === 429) throw new ProviderError(`${what} is limiting how much can be sent. Try again in a few minutes.`)
  if (r.status >= 500) throw new ProviderError(sending ? `${what} had a fault, so it is not known whether this went out. Check in ${what} before you send it again.` : `${what} has a fault. Try again later.`, sending)
  if (!r.ok) throw new ProviderError(`${what} did not accept this (${r.status}).`)
  return j ?? {}
}
const form = (o: Record<string, string>) => new URLSearchParams(Object.entries(o).filter(([, v]) => v))
const bare = (phone: string) => phone.replace(/^\+/, '')

const watiHost = () => env('WATI_API_HOST').replace(/\/+$/, '')
const wati: Provider = {
  id: 'wati', asks: [{ key: 'WATI_API_HOST', label: 'API address', hint: 'Like https://live-mt-server.wati.io' }, { key: 'WATI_API_TOKEN', label: 'Access token', secret: true }, { key: 'WATI_NUMBER', label: 'Your WhatsApp number', optional: true }],
  name: 'WATI', channel: 'whatsapp', env: ['WATI_API_HOST', 'WATI_API_TOKEN'], hook: 'wati', confirms: 'WATI reports sent, delivered and read.',
  account: () => env('WATI_NUMBER') || null,
  check: async () => {
    if (!/^https:\/\/([\w-]+\.)+wati\.io$/.test(watiHost())) throw new ProviderError('The WATI API address must look like https://live-mt-server.wati.io, with nothing after it.')
    const r = await call('WATI', `${watiHost()}/api/ext/v3/account/credits`, { headers: { authorization: `Bearer ${env('WATI_API_TOKEN')}` } })
    if (r.success === false) throw new ProviderError('WATI answered, but refused the request. Check the token’s permissions.')
    return { account: env('WATI_NUMBER') || 'Number set in WATI' }
  },
  send: async (o) => {
    const post = (path: string, b: object) => call('WATI', `${watiHost()}${path}`, { method: 'POST', headers: { authorization: `Bearer ${env('WATI_API_TOKEN')}`, 'content-type': 'application/json' }, body: JSON.stringify(b) }, true)
    if (o.free) {
      const r = await post('/api/ext/v3/conversations/messages/text', { target: bare(o.to), text: o.text }), m = r.message ?? {}
      if (r.success === false || m.failed_detail || (!m.id && !m.local_message_id)) throw new ProviderError(`WATI did not send this: ${String(m.failed_detail ?? r.error ?? 'no reason given').slice(0, 160)}`)
      return { status: 'accepted', refs: [m.id, m.local_message_id, m.whatsapp_message_id].filter(Boolean).map(String), next: 'WATI will report when it is delivered and read.' }
    }
    const t = o.settings.template as string | undefined
    if (!t) throw new ProviderError('This student has not written on WhatsApp in the last 24 hours, so WhatsApp allows only an approved template. The manager must name one on the Channels page.')
    const params = [{ name: String(o.settings.name_field || 'name'), value: o.name }, ...(o.settings.text_field === '' ? [] : [{ name: String(o.settings.text_field || 'message'), value: o.text.replace(/\s+/g, ' ').slice(0, 900) }])]
    const r = await post('/api/ext/v3/messageTemplates/send', { template_name: t, broadcast_name: `educrm_${o.id.slice(0, 8)}`, recipients: [{ phone_number: bare(o.to), local_message_id: o.id, custom_params: params }] })
    const bad = r.recipients?.[0]?.errors?.[0]
    if (r.success === false || bad) throw new ProviderError(`WATI did not send this: ${String(bad?.message ?? bad ?? r.error ?? 'no reason given').slice(0, 160)}`)
    return { status: 'accepted', refs: [o.id], shown: `Template “${t}”: ${o.text}`, next: 'WATI will report when it is delivered and read.' }
  },
}
const meta: Provider = {
  id: 'meta', asks: [{ key: 'WHATSAPP_PHONE_NUMBER_ID', label: 'Phone number ID', hint: 'A long number, not the phone number itself' }, { key: 'WHATSAPP_ACCESS_TOKEN', label: 'Access token', secret: true }, { key: 'WHATSAPP_APP_SECRET', label: 'App secret', secret: true, hint: 'App settings, Basic. It proves that replies really come from Meta.' }],
  name: 'WhatsApp Cloud API', channel: 'whatsapp', env: ['WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_APP_SECRET', 'WHATSAPP_VERIFY_TOKEN'], hook: 'whatsapp', confirms: 'Meta reports sent, delivered and read.',
  account: () => env('WHATSAPP_PHONE_NUMBER_ID') || null,
  check: async () => { const r = await call('Meta', `https://graph.facebook.com/v23.0/${encodeURIComponent(env('WHATSAPP_PHONE_NUMBER_ID'))}?fields=display_phone_number,verified_name`, { headers: { authorization: `Bearer ${env('WHATSAPP_ACCESS_TOKEN')}` } }); return { account: [r.verified_name, r.display_phone_number].filter(Boolean).join(', ') } },
  send: async (o) => {
    const t = o.settings.template as string | undefined
    if (!o.free && !t) throw new ProviderError('This student has not written on WhatsApp in the last 24 hours, so WhatsApp allows only an approved template. The manager must name one on the Channels page.')
    const plain = t === 'hello_world' // Meta's own first template. It has fixed words, so it can prove a connection but cannot carry a counsellor's message.
    if (!o.free && plain && !o.settings.test) throw new ProviderError('This student has not written on WhatsApp in the last 24 hours. “hello_world” is only for testing and cannot carry your words. Ask the student to write first, or name an approved template on the Channels page.')
    const r = await call('Meta', `https://graph.facebook.com/v23.0/${encodeURIComponent(env('WHATSAPP_PHONE_NUMBER_ID'))}/messages`, { method: 'POST', headers: { authorization: `Bearer ${env('WHATSAPP_ACCESS_TOKEN')}`, 'content-type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', to: bare(o.to), ...(o.free ? { type: 'text', text: { body: o.text } } : { type: 'template', template: plain ? { name: t, language: { code: 'en_US' } } : { name: t, language: { code: o.settings.language || 'en' }, components: [{ type: 'body', parameters: [{ type: 'text', text: o.name }, { type: 'text', text: o.text.replace(/\s+/g, ' ').slice(0, 900) }] }] } }) }) }, true)
    const id = r.messages?.[0]?.id
    if (!id) throw new ProviderError('Meta answered without a message number, so it is not known whether this went out.', true)
    return { status: 'accepted', refs: [String(id)], ...(o.free ? {} : { shown: `Template “${t}”: ${o.text}` }), next: 'WhatsApp will report when it is delivered and read.' }
  },
}

// ---------- Gmail ----------
const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me'
export const GMAIL_SCOPES = ['https://www.googleapis.com/auth/gmail.send', 'https://www.googleapis.com/auth/gmail.readonly']
export async function googleToken(b: Record<string, string>) {
  let r: Response
  try { r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', signal: AbortSignal.timeout(12_000), body: form({ client_id: env('GOOGLE_CLIENT_ID'), client_secret: env('GOOGLE_CLIENT_SECRET'), ...b }) }) } catch { throw new ProviderError('Google did not answer. Try again in a minute.') }
  const j = (await r.json().catch(() => ({}))) as any
  if (!r.ok || !j.access_token) throw new ProviderError(j.error === 'invalid_grant' ? 'Google ended this connection. The manager must connect the mailbox again. In a Google project still marked “Testing”, this happens every 7 days.' : 'Google refused the sign-in details. Check the client ID, the secret and the return address.')
  return j as { access_token: string; refresh_token?: string; scope?: string }
}
const gmailCall = (token: string, path: string, init: RequestInit = {}, sending = false) => call('Gmail', `${GMAIL}${path}`, { ...init, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' } }, sending)
export const gmailProfile = (token: string) => gmailCall(token, '/profile') as Promise<{ emailAddress: string }>
export const gmailToken = async (refresh: string | null | undefined) => { if (!refresh) throw new ProviderError('No mailbox is connected yet.'); return (await googleToken({ grant_type: 'refresh_token', refresh_token: refresh })).access_token }
const word = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`)
const oneLine = (s: string) => s.replace(/[\r\n]+/g, ' ').trim()
export function mime(o: { from: string; to: string; subject: string; text: string; id: string; reply?: string | null }) {
  const domain = o.from.split('@')[1] ?? 'educrm.invalid'
  return [`From: ${oneLine(o.from)}`, `To: ${oneLine(o.to)}`, `Subject: ${word(oneLine(o.subject))}`, `Message-ID: <${o.id}@${domain}>`, `X-EduCRM-Message: ${o.id}`, ...(o.reply ? [`In-Reply-To: ${oneLine(o.reply)}`, `References: ${oneLine(o.reply)}`] : []), 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', Buffer.from(o.text).toString('base64').replace(/(.{76})/g, '$1\r\n')].join('\r\n')
}
const gmail: Provider = {
  id: 'gmail', asks: [],
  name: 'Gmail', channel: 'email', env: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'PUBLIC_URL'], hook: null, confirms: 'Gmail confirms that it accepted a message. Email has no delivery receipt, so EduCRM shows “accepted” and reports a message that comes back.',
  account: () => null,
  check: async (_row, secret) => ({ account: (await gmailProfile(await gmailToken(secret))).emailAddress }),
  send: async (o) => {
    const token = await gmailToken(o.secret), raw = mime({ from: o.account!, to: o.to, subject: o.subject || 'From the admissions office', text: o.text, id: o.id, reply: o.settings.reply })
    const r = await gmailCall(token, '/messages/send', { method: 'POST', body: JSON.stringify({ raw: Buffer.from(raw).toString('base64url'), ...(o.thread ? { threadId: o.thread } : {}) }) }, true)
    if (!r.id) throw new ProviderError('Gmail answered without a message number, so it is not known whether this went out.', true)
    return { status: 'accepted', refs: [String(r.id)], thread: r.threadId ?? null, next: 'Gmail accepted it. A reply, or a notice that it could not be delivered, will appear here.' }
  },
}
export interface Mail { id: string; thread: string; from: string; subject: string; messageId: string; text: string; bounce: boolean }
const part = (p: any): string => p?.mimeType === 'text/plain' && p.body?.data ? Buffer.from(p.body.data, 'base64url').toString('utf8') : (p?.parts ?? []).map(part).find(Boolean) ?? ''
/** The student's new words only: what they wrote above the quoted older message. */
export const newWords = (t: string) => t.replace(/\r/g, '').split(/\n(?:On .{5,200}\bwrote:|-{2,} ?(?:Original|Forwarded) message|From: )/i)[0].split('\n').filter((l) => !l.startsWith('>')).join('\n').trim()
/** Reads recent mail. The caller keeps only what belongs to a student, and forgets the rest. */
export async function gmailInbox(token: string, known: (id: string) => boolean): Promise<Mail[]> {
  const list = await gmailCall(token, `/messages?maxResults=25&q=${encodeURIComponent('in:inbox newer_than:3d -from:me')}`), ids = ((list.messages ?? []) as { id: string }[]).map((m) => m.id).filter((id) => !known(id)).slice(0, 12)
  return Promise.all(ids.map(async (id) => {
    const m = await gmailCall(token, `/messages/${id}?format=full`), head = (n: string) => String((m.payload?.headers ?? []).find((h: any) => h.name.toLowerCase() === n)?.value ?? ''), from = (head('from').match(/<([^>]+)>/)?.[1] ?? head('from')).trim().toLowerCase()
    return { id, thread: String(m.threadId ?? ''), from, subject: head('subject'), messageId: head('message-id'), text: newWords(part(m.payload) || String(m.snippet ?? '')), bounce: /^(mailer-daemon|postmaster)@/.test(from) }
  }))
}

// ---------- Any mailbox with an app password. The mail servers are a fixed list, so no address typed here can point the server somewhere else. ----------
const MAIL: Record<string, [string, string]> = { gmail: ['smtp.gmail.com', 'imap.gmail.com'], zoho: ['smtp.zoho.in', 'imap.zoho.in'], yahoo: ['smtp.mail.yahoo.com', 'imap.mail.yahoo.com'] }
const box = () => { const [smtp, imap] = MAIL[env('MAIL_SERVICE') || 'gmail'] ?? MAIL.gmail; return { smtp, imap, user: env('MAIL_USER').toLowerCase(), pass: env('MAIL_PASSWORD').replace(/\s+/g, '') } }
const mailFault = (e: any, sending = false) => { if (e instanceof ProviderError) return e
  if (e?.code === 'EAUTH' || e?.authenticationFailed) return new ProviderError('The mail service refused the sign-in. Use an app password made for EduCRM, not your normal password, and check the address.')
  if (e?.code === 'EENVELOPE' || (e?.responseCode >= 500 && e?.responseCode < 600)) return new ProviderError('The mail service did not accept this message. Check the student’s address, and whether today’s sending limit is reached.')
  return new ProviderError(sending && !['ECONNECTION', 'EDNS', 'ECONNREFUSED'].includes(e?.code) ? 'The mail service did not answer in time, so it is not known whether this went out. Look in the Sent folder before you send it again.' : 'The mail service did not answer. Try again in a minute.', sending && !['ECONNECTION', 'EDNS', 'ECONNREFUSED'].includes(e?.code)) }
/** Replaced in tests, so that no test ever reaches a real mail server. */
export const post = {
  smtp: async (b: ReturnType<typeof box>) => (await import('nodemailer')).default.createTransport({ host: b.smtp, port: 465, secure: true, auth: { user: b.user, pass: b.pass }, connectionTimeout: 9000, greetingTimeout: 9000, socketTimeout: 12_000 }) as { verify: () => Promise<unknown>; sendMail: (m: any) => Promise<any>; close: () => void },
  imap: async (b: ReturnType<typeof box>) => { const { ImapFlow } = await import('imapflow'), c = new ImapFlow({ host: b.imap, port: 993, secure: true, auth: { user: b.user, pass: b.pass }, logger: false, connectionTimeout: 9000, greetingTimeout: 9000, socketTimeout: 12_000 }); c.on('error', () => {}); await c.connect(); return c as any },
}
const mailbox: Provider = {
  id: 'mailbox', asks: [{ key: 'MAIL_SERVICE', label: 'Mail service', choices: [['gmail', 'Gmail or Google Workspace'], ['zoho', 'Zoho Mail'], ['yahoo', 'Yahoo Mail']] }, { key: 'MAIL_USER', label: 'Email address' }, { key: 'MAIL_PASSWORD', label: 'App password', secret: true, hint: '16 letters. Never your normal password.' }, { key: 'MAIL_NAME', label: 'Name that students see', optional: true }],
  name: 'Mailbox', channel: 'email', env: ['MAIL_USER', 'MAIL_PASSWORD'], hook: null, confirms: 'The mail service confirms that it accepted a message. Email has no delivery receipt, so EduCRM shows “accepted” and reports a message that comes back.', account: () => env('MAIL_USER') || null,
  check: async () => { const b = box(); try { const t = await post.smtp(b); await t.verify(); t.close(); const c = await post.imap(b); await c.logout() } catch (e) { throw mailFault(e) } return { account: b.user } },
  send: async (o) => {
    const b = box(), id = `<${o.id}@${b.user.split('@')[1]}>`
    try {
      const t = await post.smtp(b), r = await t.sendMail({ from: { name: oneLine(env('MAIL_NAME')), address: b.user }, to: o.to, subject: oneLine(o.subject || 'From the admissions office'), text: o.text, messageId: id, headers: { 'X-EduCRM-Message': o.id }, ...(o.settings.reply ? { inReplyTo: oneLine(o.settings.reply), references: oneLine(o.settings.reply) } : {}) }); t.close()
      if (!(r.accepted ?? []).length) throw new ProviderError('The mail service refused this address. Check it with the student.')
      return { status: 'accepted', refs: [id], next: 'The mail service accepted it. A reply, or a notice that it could not be delivered, will appear here.' }
    } catch (e) { throw mailFault(e, true) }
  },
}
const words = (h: string) => h.replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, '').replace(/<(br|\/p|\/div|\/tr|\/li)[^>]*>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, '’').replace(/&amp;/g, '&')
const leaf = (n: any, type: string): string | null => (n?.type === type && n.disposition !== 'attachment' ? n.part ?? '1' : (n?.childNodes ?? []).map((x: any) => leaf(x, type)).find(Boolean) ?? null)
export interface Envelope { id: string; from: string; name: string; subject: string; messageId: string; refs: string[]; bounce: boolean; bulk: boolean }
/** Looks at senders and subjects first. The words are fetched only for mail that `want` keeps, so private mail in the same box is never read. */
export async function mailInbox(known: (id: string) => boolean, since: Date, want: (xs: Envelope[]) => Promise<Set<string>>): Promise<{ looked: string[]; mails: (Envelope & { text: string })[] }> {
  let c: any
  try {
    c = await post.imap(box()); await c.mailboxOpen('INBOX', { readOnly: true })
    const uids = ((await c.search({ since }, { uid: true })) || []) as number[], valid = String(c.mailbox?.uidValidity ?? ''), fresh = uids.filter((u) => !known(`${valid}-${u}`)).slice(-60), all: (Envelope & { uid: number; body: any })[] = [], me = box().user
    if (fresh.length) for await (const m of c.fetch(fresh, { envelope: true, bodyStructure: true, internalDate: true, headers: ['references', 'in-reply-to', 'list-unsubscribe', 'auto-submitted', 'precedence'] }, { uid: true })) {
      if (+new Date(m.internalDate) < +since) continue
      const h = String(m.headers ?? ''), f = m.envelope?.from?.[0] ?? {}, from = String(f.address ?? '').toLowerCase(); if (!from || from === me) continue
      all.push({ id: `${valid}-${m.uid}`, uid: m.uid, body: m.bodyStructure, from, name: String(f.name ?? ''), subject: String(m.envelope.subject ?? ''), messageId: String(m.envelope.messageId ?? ''), refs: h.match(/<[^<>\s]+>/g) ?? [], bounce: /^(mailer-daemon|postmaster)@/.test(from), bulk: /^list-unsubscribe:|^precedence:\s*(bulk|list|junk)|^auto-submitted:\s*auto/im.test(h) || /^(no-?reply|do-?not-?reply|notifications?|newsletter)\b/.test(from) })
    }
    const keep = await want(all), mails: (Envelope & { text: string })[] = []
    for (const { uid, body, ...m } of all.filter((x) => keep.has(x.id)).slice(0, 12)) {
      const plain = leaf(body, 'text/plain'), html = plain ? null : leaf(body, 'text/html'), at = plain ?? html; let raw = ''
      if (at) { const d = await c.download(String(uid), at, { uid: true, maxBytes: 200_000 }), bits: Buffer[] = []; for await (const x of d.content) bits.push(Buffer.from(x)); raw = Buffer.concat(bits).toString('utf8') }
      mails.push({ ...m, text: newWords(html ? words(raw) : raw) })
    }
    // A long inbox is read in parts, so what was not reached stays unknown and comes next time.
    const late = new Set(all.filter((x) => keep.has(x.id)).slice(12).map((x) => x.id)); return { looked: fresh.map((u) => `${valid}-${u}`).filter((x) => !late.has(x)), mails }
  } catch (e) { throw mailFault(e) } finally { await c?.logout?.().catch(() => {}) }
}

// ---------- SMS through the institution's own Android phone and SIM ----------
const GATE = 'https://api.sms-gate.app/3rdparty/v1', gateAuth = () => ({ authorization: `Basic ${Buffer.from(`${env('SMSGATE_USER')}:${env('SMSGATE_PASSWORD')}`).toString('base64')}`, 'content-type': 'application/json' })
export const gateMessage = (id: string) => call('The SMS phone', `${GATE}/messages/${encodeURIComponent(id)}`, { headers: gateAuth() })
const phone: Provider = {
  id: 'android', asks: [{ key: 'SMSGATE_USER', label: 'Username', hint: 'On the app’s home screen, under Cloud server' }, { key: 'SMSGATE_PASSWORD', label: 'Password', secret: true }, { key: 'SMSGATE_NUMBER', label: 'Number of the SIM', optional: true }],
  name: 'Office Android phone', channel: 'sms', env: ['SMSGATE_USER', 'SMSGATE_PASSWORD'], hook: 'android-sms', confirms: 'The phone reports sent, delivered or failed, and passes on replies.', account: () => env('SMSGATE_NUMBER') || null,
  check: async () => { await call('The SMS phone', `${GATE}/webhooks`, { headers: gateAuth() }); return { account: env('SMSGATE_NUMBER') || 'The SIM in the office phone' } },
  ready: async (hook) => {
    const now = await call('The SMS phone', `${GATE}/webhooks`, { headers: gateAuth() }), site = new URL(hook).origin, list = (Array.isArray(now) ? now : []) as Row[]
    for (const x of list) if (String(x.url).startsWith(`${site}/`) && x.url !== hook) await call('The SMS phone', `${GATE}/webhooks/${encodeURIComponent(x.id)}`, { method: 'DELETE', headers: gateAuth() })
    for (const event of ['sms:received', 'sms:sent', 'sms:delivered', 'sms:failed']) if (!list.some((x) => x.url === hook && x.event === event)) await call('The SMS phone', `${GATE}/webhooks`, { method: 'POST', headers: gateAuth(), body: JSON.stringify({ url: hook, event }) })
  },
  send: async (o) => { await call('The SMS phone', `${GATE}/messages`, { method: 'POST', headers: gateAuth(), body: JSON.stringify({ id: o.id, textMessage: { text: o.text }, phoneNumbers: [o.to], withDeliveryReport: true }) }, true); return { status: 'accepted', refs: [o.id], next: 'The office phone will report when it is sent and delivered.' } },
}
// ---------- Jitsi: a video room that needs no account and no key ----------
const jitsi: Provider = {
  id: 'jitsi', asks: [], name: 'Jitsi Meet', channel: 'video', env: [], hook: null, confirms: 'A private room is opened for each meeting. The link is then sent by email or WhatsApp, which report their own delivery.', account: () => 'meet.jit.si', check: async () => ({ account: 'meet.jit.si' }),
  send: async (o) => ({ status: 'accepted', refs: [], thread: `https://meet.jit.si/admissions-${randomBytes(12).toString('hex')}`, next: 'The room is ready. Open the link first and sign in as the host, then the student can come in.' }),
}

// ---------- Exotel: calls and SMS ----------
const exo = (path: string) => `https://${env('EXOTEL_HOST') || 'api.in.exotel.com'}/v1/Accounts/${encodeURIComponent(env('EXOTEL_ACCOUNT_SID'))}${path}`
const exoAuth = () => ({ authorization: `Basic ${Buffer.from(`${env('EXOTEL_API_KEY')}:${env('EXOTEL_API_TOKEN')}`).toString('base64')}` })
const EXO = ['EXOTEL_ACCOUNT_SID', 'EXOTEL_API_KEY', 'EXOTEL_API_TOKEN']
const EXO_ASKS: Asked[] = [{ key: 'EXOTEL_ACCOUNT_SID', label: 'Account SID' }, { key: 'EXOTEL_API_KEY', label: 'API key', secret: true }, { key: 'EXOTEL_API_TOKEN', label: 'API token', secret: true }, { key: 'EXOTEL_HOST', label: 'Region', choices: [['api.in.exotel.com', 'Mumbai'], ['api.exotel.com', 'Singapore']] }]
const exoCheck = async (from: string) => { if (!/^[\w.-]+\.exotel\.com$/.test(env('EXOTEL_HOST') || 'api.in.exotel.com')) throw new ProviderError('EXOTEL_HOST must be api.exotel.com or api.in.exotel.com.'); await call('Exotel', exo('/Calls.json?PageSize=1'), { headers: exoAuth() }); return { account: from } }
export const exotelCall = (sid: string) => call('Exotel', exo(`/Calls/${encodeURIComponent(sid)}.json?details=true`), { headers: exoAuth() })
export const exotelSms = (sid: string) => call('Exotel', exo(`/SMS/Messages/${encodeURIComponent(sid)}.json`), { headers: exoAuth() })
const calls: Provider = {
  id: 'exotel-call', asks: [...EXO_ASKS, { key: 'EXOTEL_CALLER_ID', label: 'Your Exotel number (ExoPhone)', hint: 'Students see this number' }],
  name: 'Exotel calls', channel: 'call', env: [...EXO, 'EXOTEL_CALLER_ID'], hook: 'exotel-call', confirms: 'Exotel reports whether both sides answered and how long they spoke.', account: () => env('EXOTEL_CALLER_ID') || null, check: () => exoCheck(env('EXOTEL_CALLER_ID')),
  send: async (o) => {
    if (!o.agent) throw new ProviderError('Your own phone number is not set, so EduCRM cannot ring you. Ask your manager to add it on the People page.')
    const b = form({ From: o.agent, To: o.to, CallerId: env('EXOTEL_CALLER_ID'), CallType: 'trans', CustomField: o.id, StatusCallback: o.hook, StatusCallbackContentType: 'application/json' }); b.append('StatusCallbackEvents[0]', 'terminal'); b.append('StatusCallbackEvents[1]', 'answered')
    const r = await call('Exotel', exo('/Calls/connect.json'), { method: 'POST', headers: exoAuth(), body: b }, true), sid = r.Call?.Sid
    if (!sid) throw new ProviderError('Exotel answered without a call number, so it is not known whether the call started.', true)
    return { status: 'accepted', refs: [String(sid)], next: 'Your phone rings first. When you answer, the student is called. The result and length appear here afterwards.' }
  },
}
const sms: Provider = {
  id: 'exotel-sms', asks: [...EXO_ASKS, { key: 'EXOTEL_SMS_SENDER', label: 'Sender name' }, { key: 'EXOTEL_DLT_ENTITY_ID', label: 'DLT entity ID' }, { key: 'EXOTEL_DLT_TEMPLATE_ID', label: 'DLT template ID' }],
  name: 'Exotel SMS', channel: 'sms', env: [...EXO, 'EXOTEL_SMS_SENDER', 'EXOTEL_DLT_ENTITY_ID', 'EXOTEL_DLT_TEMPLATE_ID'], hook: 'exotel-sms', confirms: 'Exotel reports sent or failed for each message.', account: () => env('EXOTEL_SMS_SENDER') || null, check: () => exoCheck(env('EXOTEL_SMS_SENDER')),
  send: async (o) => {
    const r = await call('Exotel', exo('/Sms/send.json'), { method: 'POST', headers: exoAuth(), body: form({ From: env('EXOTEL_SMS_SENDER'), To: o.to, Body: o.text, DltEntityId: env('EXOTEL_DLT_ENTITY_ID'), DltTemplateId: env('EXOTEL_DLT_TEMPLATE_ID'), SmsType: 'transactional', StatusCallback: o.hook, CustomField: o.id }) }, true), sid = r.SMSMessage?.Sid
    if (!sid) throw new ProviderError('Exotel answered without a message number, so it is not known whether this went out.', true)
    return { status: 'accepted', refs: [String(sid)], next: 'Exotel will report whether the network delivered it.' }
  },
}

// ---------- Microsoft Teams ----------
const teamsToken = async () => { const r = await call('Microsoft', `https://login.microsoftonline.com/${encodeURIComponent(env('TEAMS_TENANT_ID'))}/oauth2/v2.0/token`, { method: 'POST', body: form({ client_id: env('TEAMS_CLIENT_ID'), client_secret: env('TEAMS_CLIENT_SECRET'), scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials' }) }); if (!r.access_token) throw new ProviderError('Microsoft refused the sign-in details.'); return r.access_token as string }
const teams: Provider = {
  id: 'teams', asks: [{ key: 'TEAMS_TENANT_ID', label: 'Directory (tenant) ID' }, { key: 'TEAMS_CLIENT_ID', label: 'Application (client) ID' }, { key: 'TEAMS_CLIENT_SECRET', label: 'Client secret', secret: true }, { key: 'TEAMS_ORGANISER_ID', label: 'Organiser’s object ID' }],
  name: 'Microsoft Teams', channel: 'video', env: ['TEAMS_TENANT_ID', 'TEAMS_CLIENT_ID', 'TEAMS_CLIENT_SECRET', 'TEAMS_ORGANISER_ID'], hook: null, confirms: 'Teams creates a real meeting. The link is then sent by email or WhatsApp, which report their own delivery.', account: () => env('TEAMS_ORGANISER_ID') || null,
  check: async () => { await teamsToken(); return { account: env('TEAMS_ORGANISER_ID') } },
  send: async (o) => {
    const at = new Date(o.settings.at ?? Date.now() + 5 * 60_000), r = await call('Microsoft Teams', `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(env('TEAMS_ORGANISER_ID'))}/onlineMeetings`, { method: 'POST', headers: { authorization: `Bearer ${await teamsToken()}`, 'content-type': 'application/json' }, body: JSON.stringify({ subject: 'Admissions counselling', startDateTime: at.toISOString(), endDateTime: new Date(+at + 45 * 60_000).toISOString() }) }, true)
    if (!r.joinWebUrl) throw new ProviderError('Teams did not create the meeting.')
    return { status: 'accepted', refs: [String(r.id ?? '')].filter(Boolean), thread: String(r.joinWebUrl), next: 'The meeting exists. The link is on its way to the student.' }
  },
}
export const PROVIDERS: Record<string, () => Provider> = { whatsapp: () => (!missing(meta).length && missing(wati).length ? meta : wati), email: () => gmail, call: () => calls, sms: () => sms, video: () => teams }
/** What a manager can choose for each channel, the cheapest and simplest first. */
export const CHOICES: Record<string, Provider[]> = { email: [mailbox, gmail], whatsapp: [meta, wati], call: [calls], sms: [phone, sms], video: [jitsi, teams] }
export const byId = (channel: string, id?: string | null) => CHOICES[channel]?.find((p) => p.id === id)
/** The service this institution chose. Without a choice, the one set up on the server. */
export const chosen = (channel: string, row?: Row | null): Provider => byId(channel, row?.via) ?? PROVIDERS[channel]()
