import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Check, CircleAlert, Footprints, Globe, Mail, MessageCircle, MessageSquareText, NotebookPen, Phone, Video, X, type LucideIcon } from 'lucide-react'
import { api, ApiError } from './api'

export interface Ai { demo?: true; connected: boolean; where: 'server' | 'office' | 'demo' | null; machine: string | null; model: string; label: string; device: boolean; seen: string | null; test: { ok: boolean; model: string; ms: number; at: string; found: string[]} | null; needs: string | null; installed: { name: string; size: number }[]; version: string | null; shared: boolean }
export interface Me { id: string; name: string; role: 'counsellor' | 'lead' | 'manager'; role_name: string; team: string | null; lead: string | null; institution: string; sandbox: boolean; pretend: boolean; open: boolean; can: string[]; programmes: string[]; reply: number; intake: string; topics: Record<string, string>; fields: Record<string, string>; ai: Ai }
export interface Sent { id: string; student: string; channel: string; to: string; mode: string; status: string; provider: string; account: string | null; ref: string | null; next: string; error?: string; planned?: { text: string; due: string } | null }
interface ShellValue {
  me: Me; can: (action: string) => boolean; toast: (t: string, bad?: boolean) => void; go: (p: string) => void; fail: (e: unknown) => void; ask: (q?: string) => void; add: () => void
  /** Goes up when something this person may see has changed anywhere. Pages load again when it does. */
  bump: number; touch: () => void
  /** Opens the student list with exactly the records behind a number. */
  show: (f: Record<string, string | boolean | undefined>) => void
  /** Shows what really happened to a message: who, where, through which account, and what comes next. */
  receipt: (s: Sent) => void
}
export const Shell = createContext<ShellValue>(null as any)
export const useShell = () => useContext(Shell)
/** What just went wrong. An open form shows it itself, because the page behind a form cannot be reached. */
export const Trouble = createContext<{ text: string; clear: () => void }>({ text: '', clear: () => {} })

export const CH: Record<string, { label: string; icon: LucideIcon }> = {
  call: { label: 'Call', icon: Phone }, whatsapp: { label: 'WhatsApp', icon: MessageCircle }, sms: { label: 'SMS', icon: MessageSquareText }, email: { label: 'Email', icon: Mail },
  webchat: { label: 'Web chat', icon: Globe }, video: { label: 'Video', icon: Video }, walkin: { label: 'Walk-in', icon: Footprints }, note: { label: 'Note', icon: NotebookPen },
}
export const STAGES = [['new', 'New'], ['contacted', 'Contacted'], ['counselling', 'Counselling'], ['applied', 'Applied'], ['offered', 'Offered'], ['enrolled', 'Enrolled'], ['lost', 'Not joining']] as const
export const stageName = (s: string) => STAGES.find(([k]) => k === s)?.[1] ?? s
/** What is known about a message. "Accepted" is not "delivered", and the words say so. */
export const STATUS: Record<string, [string, string]> = { queued: ['', 'Waiting to go out'], accepted: ['info', 'Accepted by the service'], sent: ['info', 'Sent'], delivered: ['good', 'Delivered'], read: ['good', 'Read'], failed: ['late', 'Not delivered'], unsure: ['wait', 'Result not known'], simulated: ['', 'Simulated'] }
export const TONE: Record<string, [string, string]> = { late: ['late', 'Late'], question: ['wait', 'Answer ready'], holding: ['wait', 'Waiting'], new: ['info', 'New'], documents: ['wait', 'Papers missing'], stalled: ['wait', 'Gone quiet'], offer: ['info', 'Offer open'], planned: ['info', 'Planned'], waiting: ['', 'With manager'], quiet: ['good', 'Up to date'] }
/** Only for reading typed text. The programmes on offer come from the institution's own settings. */
export const PROGRAMMES = ['MBA Finance', 'MBA Marketing', 'MBA Business Analytics', 'BBA', 'BCom', 'BTech CSE', 'BTech AI', 'BCA']

export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null), [error, setError] = useState<ApiError | null>(null), n = useRef(0)
  const { fail } = useShell()
  const load = useCallback(async () => {
    const me = ++n.current
    try { const d = await fn(); if (me === n.current) { setData(d); setError(null) } } catch (e) { if (me === n.current) { fail(e); setError(e as ApiError) } }
  }, deps)
  useEffect(() => { void load() }, [load])
  return { data, error, reload: load, setData }
}
/** What each channel can really do now. A channel that is not live cannot be used, and says why. */
export function useChannels() { const { me } = useShell(), { data } = useLoad<{ channel: string; state: string; usable: boolean; why: string }[]>(() => api.get('/channels/state'), [me.id]); return { list: data, of: (ch: string) => data?.find((x) => x.channel === ch) ?? { channel: ch, state: '', usable: true, why: '' } } }
/** A small question mark that explains a panel. It works with the mouse, the keyboard and a finger. */
export const Hint = ({ k }: { k: string }) => <button type="button" className="hint" data-tip={k} data-tap aria-label="What is this?">?</button>
/** Runs quietly while the tab is visible. */
export function useEvery(ms: number, fn: () => void) {
  const f = useRef(fn); f.current = fn
  useEffect(() => { const t = setInterval(() => { if (!document.hidden) f.current() }, ms); return () => clearInterval(t) }, [ms])
}
export function useBusy() {
  const [busy, set] = useState(false), { fail } = useShell()
  return [busy, async (fn: () => Promise<void>) => { if (busy) return; set(true); try { await fn() } catch (e) { fail(e) } finally { set(false) } }] as const
}

const rel = new Intl.RelativeTimeFormat('en-IN', { numeric: 'auto' })
export function ago(d: string) { const m = (new Date(d).getTime() - Date.now()) / 60000, a = Math.abs(m); return a < 1 ? 'just now' : a < 60 ? rel.format(Math.round(m), 'minute') : a < 1440 ? rel.format(Math.round(m / 60), 'hour') : rel.format(Math.round(m / 1440), 'day') }
const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', ...o })
export const time = (d: string) => f({ hour: 'numeric', minute: '2-digit' }).format(new Date(d))
export const day = (d: string) => f({ weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(d))
export const when = (d: string) => `${day(d)}, ${time(d)}`

export function Avatar({ name, size = 38 }: { name: string; size?: number }) {
  return <span className={`avatar h${[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % 5}`} style={{ width: size, height: size, fontSize: size * 0.37 }} data-i={name.split(' ').map((w) => w[0]).slice(0, 2).join('')} aria-hidden />
}
/** The product's one mark: a ring with a gap means something is still owed. A full ring means it is done. */
export const Ring = ({ state = '' }: { state?: string }) => <svg className={`ring ${state}`} viewBox="0 0 20 20" aria-hidden><circle cx="10" cy="10" r="7.5" pathLength="100" /></svg>
export const Mark = () => <span className="mark"><svg viewBox="0 0 32 32" aria-hidden><path d="M22.5 11.2A8 8 0 1 0 24 16" /><circle cx="23.6" cy="10.6" r="2.7" /></svg></span>
export const Tag = ({ kind }: { kind: string }) => <span className={`tag ${TONE[kind]?.[0] ?? ''}`}>{TONE[kind]?.[1] ?? kind}</span>
export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => <div className="empty"><Ring state="good" /><h3>{title}</h3>{children && <p>{children}</p>}</div>
export const Loading = ({ rows = 4 }: { rows?: number }) => <div className="loading" role="status" aria-label="Loading">{Array.from({ length: rows }, (_, i) => <i key={i} />)}</div>
export const Problem = ({ error, retry }: { error: ApiError; retry: () => void }) => <div className="empty"><h3>This did not load</h3><p>{error.message}</p><button className="btn main" onClick={retry}>Try again</button></div>
/** Forty-eight ticks around a number. Lit ticks show how much of the whole is done. */
export function Dial({ value, of, label }: { value: number; of: number; label: string }) {
  const lit = of ? Math.round((Math.min(value, of) / of) * 48) : 0, [on, set] = useState(0)
  useEffect(() => { const t = requestAnimationFrame(() => set(lit)); return () => cancelAnimationFrame(t) }, [lit])
  return <div className="dial" role="img" aria-label={label}><svg viewBox="0 0 160 160" aria-hidden>{Array.from({ length: 48 }, (_, i) => <line key={i} className={i < on ? 'lit' : ''} style={{ '--i': i } as any} x1="80" y1="5" x2="80" y2={i % 12 ? 15 : 19} transform={`rotate(${i * 7.5} 80 80)`} />)}</svg><b aria-hidden>{value}</b></div>
}

export function Dialog({ title, onClose, children, kind = '' }: { title: string; onClose: () => void; children: ReactNode; kind?: '' | 'right' }) {
  const ref = useRef<HTMLDialogElement>(null), id = useId(), bad = useContext(Trouble), seen = useRef(false), last = useRef(bad), down = useRef(false), typed = useRef(false), note = useRef<HTMLParagraphElement>(null)
  last.current = bad; if (bad.text) seen.current = true
  useEffect(() => { ref.current?.showModal(); return () => { if (seen.current && last.current.text) last.current.clear() } }, [])
  useEffect(() => { if (bad.text) note.current?.scrollIntoView({ block: 'nearest' }) }, [bad.text])
  return <dialog ref={ref} className={kind} aria-labelledby={id} onClose={onClose} onInput={() => { typed.current = true }} onPointerDown={(e) => { down.current = e.target === ref.current }} onClick={(e) => { if (e.target === ref.current && down.current && !typed.current) ref.current?.close() }}>
    <div className="sheet"><header><h2 id={id}>{title}</h2><button type="button" className="icon" aria-label="Close" onClick={() => ref.current?.close()}><X size={19} /></button></header>{bad.text && <p ref={note} className="trouble" role="alert"><CircleAlert size={17} /><span>{bad.text}</span></p>}{children}</div>
  </dialog>
}
export const Field = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>
export const Seg = ({ label, value, set, options, tabs }: { label: string; value: string; set: (v: string) => void; options: [string, ReactNode][]; tabs?: boolean }) => <div className="seg" role={tabs ? 'tablist' : 'radiogroup'} aria-label={label} onKeyDown={(e) => {
  const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0; if (!d) return; e.preventDefault()
  const n = (options.findIndex((o) => o[0] === value) + d + options.length) % options.length; set(options[n][0]); (e.currentTarget.children[n] as HTMLElement).focus()
}}>{options.map(([k, l]) => <button type="button" key={k} role={tabs ? 'tab' : 'radio'} tabIndex={k === value ? 0 : -1} {...(tabs ? { 'aria-selected': k === value } : { 'aria-checked': k === value })} onClick={() => set(k)}>{l}</button>)}</div>
export const Tick = ({ on, children, onClick, disabled }: { on: boolean; children: ReactNode; onClick: () => void; disabled?: boolean }) => <button type="button" className="check" role="checkbox" aria-checked={on} disabled={disabled} onClick={onClick}><i><Check size={13} strokeWidth={3} /></i>{children}</button>
/** A small menu. It closes on Escape, on a choice, or when attention moves away. */
/** A menu in the browser's top layer, so no scrolling panel can cut it off. It opens below its button, or above when there is no room. */
export function Menu({ button, children, label, end = true, width, className = 'icon', tip }: { button: ReactNode; children: ReactNode; label: string; end?: boolean; width?: number; className?: string; tip?: string }) {
  const [open, set] = useState(false), box = useRef<HTMLDivElement>(null), list = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const m = list.current, b = box.current?.firstElementChild?.getBoundingClientRect(); if (!open || !m || !b) return
    m.showPopover(); const w = m.offsetWidth, h = m.offsetHeight, below = b.bottom + h + 14 < innerHeight || b.top < h + 14
    m.style.left = `${Math.max(8, Math.min(end ? b.right - w : b.left, innerWidth - w - 8))}px`; m.style.top = `${below ? b.bottom + 7 : b.top - h - 7}px`; m.style.transformOrigin = `${below ? 'top' : 'bottom'} ${end ? 'right' : 'left'}`
    m.querySelector<HTMLElement>('button, a')?.focus({ preventScroll: true })
    const out = (e: Event) => { if (!box.current?.contains(e.target as Node)) set(false) }, gone = () => set(false)
    addEventListener('pointerdown', out); addEventListener('resize', gone); return () => { removeEventListener('pointerdown', out); removeEventListener('resize', gone) }
  }, [open])
  return <div className="has-menu" ref={box} onKeyDown={(e) => {
    if (e.key === 'Escape' && open) { e.stopPropagation(); set(false); (box.current?.firstElementChild as HTMLElement | null)?.focus() }
    if (open && ['ArrowDown', 'ArrowUp'].includes(e.key)) { e.preventDefault(); const xs = [...list.current!.querySelectorAll<HTMLElement>('button, a')], n = xs.indexOf(document.activeElement as HTMLElement); xs[(n + (e.key === 'ArrowDown' ? 1 : -1) + xs.length) % xs.length]?.focus() }
  }}><button type="button" className={className} aria-label={label} aria-expanded={open} data-tip={tip} onClick={() => set(!open)}>{button}</button>{open && <div ref={list} popover="manual" className="menu" style={{ width }} onClick={() => set(false)}>{children}</div>}</div>
}
/** When the control that had the focus is gone, moves it to the next useful place, so keyboard and screen reader users are not sent back to the start. */
/** Words typed but not sent, for each student. My day and the student's page share them, so nothing typed is lost or sent twice. */
/** Earlier and later pages of a list, and where this page is in it. */
export const Turn = ({ d, turn }: { d: { page: number; size: number; total: number }; turn: (n: number) => void }) => d.total <= d.size && !d.page ? null : <div className="bar" style={{ marginTop: 12 }}><button className="btn small" disabled={!d.page} onClick={() => turn(d.page - 1)}>Previous</button><small className="n">{Math.min(d.page * d.size + 1, d.total)} to {Math.min((d.page + 1) * d.size, d.total)} of {d.total}</small><button className="btn small" disabled={(d.page + 1) * d.size >= d.total} onClick={() => turn(d.page + 1)}>Next</button></div>
export const unsent = new Map<string, string>()
/** Words nobody sent yet survive the one reload that a new version needs, and are then removed from the browser's storage. */
export const carry = () => sessionStorage.setItem('educrm-unsent', JSON.stringify([...unsent]))
try { for (const [k, v] of JSON.parse(sessionStorage.getItem('educrm-unsent') ?? '[]')) unsent.set(k, v); sessionStorage.removeItem('educrm-unsent') } catch { /* Storage is closed in this browser. */ }
/** Shown before anything is sent, when the contact filter would change the text. */
export function Hidden({ text, busy, send, back, verb = 'Send it this way' }: { text: string; busy: boolean; send: () => void; back: () => void; verb?: string }) {
  return <div className="tile stack" role="alert" style={{ gap: 10 }}><b>EduCRM would hide part of this</b><p className="soft">It looks like a phone number or an email address. This is what would go out:</p><p className="draft">{text}</p><div className="chips"><button type="button" className="btn small" onClick={back}>Change the text</button><button type="button" className="btn small quiet" disabled={busy} onClick={send}>{verb}</button></div></div>
}
export const land = (where: string) => setTimeout(() => { const now = document.activeElement; if (now && now !== document.body && now.isConnected) return; const e = document.querySelector<HTMLElement>(where); if (e) { e.tabIndex = -1; e.focus({ preventScroll: true }) } }, 80)
/** The institution's own evening ends at 9 pm; a time "later today" must still be inside it. India time throughout. */
export function laterOptions(now = new Date()): [string, string][] {
  const ist = new Date(+now + 330 * 60000), at = (d: number, h: number) => new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + d, h) - 330 * 60000).toISOString(), h = ist.getUTCHours()
  return [...(h < 19 ? [['In two hours', new Date(+now + 72e5).toISOString()] as [string, string]] : []), ...(h < 17 ? [['This evening, 6 pm', at(0, 18)] as [string, string]] : []), ['Tomorrow, 11 am', at(1, 11)], ['In three days', at(3, 11)], ['Next week', at(7, 11)]]
}
export const toLocal = (iso: string) => new Date(new Date(iso).getTime() + 330 * 60000).toISOString().slice(0, 16)
export const fromLocal = (v: string) => new Date(`${v}:00+05:30`).toISOString()
export const lower = (t: string) => (t[0] ?? '').toLowerCase() + t.slice(1)
