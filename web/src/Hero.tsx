/** The face of each page: its own colours, and one picture drawn from that page's real figures. Nothing here is invented or decorative data. */
import type { CSSProperties, ReactNode } from 'react'
import { Check, Footprints, Globe, KeyRound, Mail, MessageCircle, MessageSquareText, Phone, ShieldAlert, ShieldCheck, UserRound, Video, type LucideIcon } from 'lucide-react'
import { Avatar, STAGES } from './ui'

type Any = any
const css = (o: Record<string, string | number>) => o as CSSProperties
export function Hero({ icon: I, label, n, unit, say, actions, children, night }: { icon: LucideIcon; label: ReactNode; n?: ReactNode; unit?: ReactNode; say?: ReactNode; actions?: ReactNode; children?: ReactNode; night?: boolean }) {
  return <section className={`hero ${night ? 'night' : ''}`}><div className="hero-t"><span className="lab"><I size={16} />{label}</span><p className="hero-n">{n !== undefined && <b>{n}</b>}{unit && <span>{unit}</span>}</p>{say && <p className="hero-s">{say}</p>}{actions && <div className="chips">{actions}</div>}</div>{children && <div className="hero-g">{children}</div>}</section>
}
/** A coloured badge at the head of a panel. */
export const Ico = ({ i: I, h }: { i: LucideIcon; h?: number }) => <span className="ico" style={h === undefined ? undefined : css({ '--ch': h })} aria-hidden><I size={18} /></span>
export const STAGE_HUE: Record<string, number> = { new: 250, contacted: 215, counselling: 292, applied: 335, offered: 78, enrolled: 148, lost: 30 }
export const CH_HUE: Record<string, number> = { call: 150, whatsapp: 145, sms: 285, email: 28, webchat: 235, video: 262, walkin: 70, note: 300 }

/** Students: a column of dots for each step. Pressing one opens its students. */
export function Path({ stages, press, stairs }: { stages: { stage: string; n: number }[]; press: (s: string) => void; stairs?: boolean }) {
  const rows = STAGES.slice(0, 6).map(([k, l]) => ({ k, l, n: stages.find((s) => s.stage === k)?.n ?? 0 })), top = Math.max(...rows.map((r) => r.n), 1), most = 8
  return <ul className={`path ${stairs ? 'stairs' : ''}`}>{rows.map((r, i) => { const on = r.n ? Math.max(1, Math.round((r.n / Math.max(top, most)) * most)) : 0; return <li key={r.k} style={css({ '--ch': STAGE_HUE[r.k], '--i': i, '--p': r.n / top })}><button disabled={!r.n} aria-label={`${r.l}: ${r.n}`} onClick={() => press(r.k)}>{stairs ? <i className="stair" /> : <span className="col-dots">{Array.from({ length: most }, (_, x) => <i key={x} className={most - x <= on ? 'on' : ''} />)}</span>}<b>{r.n}</b><small>{r.l}</small></button></li> })}</ul>
}
/** Teams: one glass for each counsellor. The level is how full they are. */
export const Glasses = ({ team, press }: { team: Any[]; press: (t: Any) => void }) => <ul className="glasses">{team.slice(0, 8).map((t) => <li key={t.id}><button onClick={() => press(t)} aria-label={`${t.name}: ${t.load} of ${t.capacity} students`}><span className={`tube ${t.capacity && t.load / t.capacity > 0.85 ? 'full' : ''} ${t.accepting ? '' : 'off'}`}><i style={{ height: `${t.capacity ? Math.min(100, (t.load / t.capacity) * 100) : 0}%` }} /></span><small>{t.name.split(' ')[0]}</small></button></li>)}</ul>
/** Automations: a lamp for each rule. A lit lamp is on; a taller one worked more. */
export function Lamps({ rules }: { rules: Any[] }) { const top = Math.max(...rules.map((r) => r.runs), 1); return <div className="lamps" role="img" aria-label={`${rules.filter((r) => r.on).length} of ${rules.length} rules are on`}>{rules.map((r) => <span key={r.key} className={r.on ? 'on' : ''} title={r.name}><i style={{ height: `${14 + (r.runs / top) * 78}px` }} /><u /></span>)}</div> }
/** Answers: every question type, lit when an approved answer exists. */
export const Shelf = ({ topics, has, press }: { topics: [string, string][]; has: (k: string) => number; press: (k: string, n: number) => void }) => <ul className="shelf">{topics.map(([k, l]) => { const n = has(k); return <li key={k}><button className={n ? 'on' : ''} aria-label={n ? `${l}: ${n} approved` : `${l}: no answer yet`} onClick={() => press(k, n)}>{n ? <Check size={13} strokeWidth={3} /> : <i />}{l}</button></li> })}</ul>
/** Waiting: the queue itself. */
export const Queue = ({ n }: { n: number }) => <div className="queue" role="img" aria-label={n ? `${n} waiting` : 'The queue is empty'}>{Array.from({ length: Math.min(n || 5, 7) }, (_, i) => <span key={i} className={n ? 'on' : ''} style={css({ '--i': i })}>{n ? <UserRound size={26} /> : null}</span>)}{n > 7 && <b>+{n - 7}</b>}</div>
/** The setup: a building with one window for each step. A finished step lights its window. */
export function Building({ steps }: { steps: Any[] }) {
  return <svg className="building" viewBox="0 0 260 176" role="img" aria-label={`${steps.filter((s) => s.done).length} of ${steps.length} windows are lit`}><circle className="sun" cx="212" cy="46" r="24" /><path className="hill" d="M0 176c40-46 96-58 150-40s86 8 110-10v50Z" /><rect className="wall" x="54" y="34" width="132" height="142" rx="10" /><path className="roof" d="M46 40 120 8l74 32Z" />{steps.map((s, i) => <rect key={s.key} className={`win-l ${s.done ? 'on' : ''}`} style={css({ '--i': i })} x={68 + (i % 4) * 28} y={52 + Math.floor(i / 4) * 34} width="20" height="24" rx="4" />)}<rect className="door" x="128" y="136" width="42" height="40" rx="6" /></svg>
}
/** People: who sits together. */
export const Tables = ({ people, teams }: { people: Any[]; teams: Any[] }) => { const live = people.filter((p) => p.active), sets = [{ id: null, name: 'Managers and others' }, ...teams].map((t) => ({ ...t, who: live.filter((p) => (p.team_id ?? null) === t.id) })).filter((t) => t.who.length || t.id); return <ul className="tables" aria-label="People by team">{sets.slice(0, 5).map((t) => <li key={t.id ?? 'none'}><span className="faces">{t.who.slice(0, 6).map((p: Any) => <Avatar key={p.id} name={p.name} size={38} />)}{!t.who.length && <span className="avatar none" />}{t.who.length > 6 && <b>+{t.who.length - 6}</b>}</span><small>{t.name}</small></li>)}</ul> }
/** Channels: every way in, on one ring. A solid line is live. */
const WAY: Record<string, LucideIcon> = { call: Phone, whatsapp: MessageCircle, sms: MessageSquareText, email: Mail, webchat: Globe, video: Video, walkin: Footprints }
export function Hub({ ways }: { ways: { key: string; on: boolean }[] }) {
  const at = ways.map((w, i) => { const a = (i / ways.length) * Math.PI * 2 - Math.PI / 2; return { ...w, x: 150 + Math.cos(a) * 118, y: 92 + Math.sin(a) * 68 } })
  return <div className="hub" role="img" aria-label={`${ways.filter((w) => w.on).length} of ${ways.length} channels are live`}><svg viewBox="0 0 300 184"><ellipse cx="150" cy="92" rx="118" ry="68" />{at.map((w) => <g key={w.key}><line className={w.on ? 'on' : ''} x1="150" y1="92" x2={w.x} y2={w.y} />{w.on && <line className="run" pathLength="100" x1={w.x} y1={w.y} x2="150" y2="92" />}</g>)}<circle className="core" cx="150" cy="92" r="25" /><path className="gap" d="M160 85a12 12 0 1 0 2 8" /></svg>{at.map((w) => { const I = WAY[w.key]; return <span key={w.key} className={w.on ? 'on' : ''} style={css({ left: `${(w.x / 300) * 100}%`, top: `${(w.y / 184) * 100}%`, '--ch': CH_HUE[w.key] })}><I size={17} /></span> })}</div>
}
/** Local AI: the chip, with the model that is really on it. */
export const Chip = ({ on, name, busy }: { on: boolean; name: string; busy?: boolean }) => <div className={`chipset ${on ? 'on' : ''} ${busy ? 'busy' : ''}`} role="img" aria-label={on ? `${name} is connected` : 'No model is connected'}>{Array.from({ length: 28 }, (_, i) => <i key={i} style={css({ '--i': i })} />)}<span><b>{name}</b></span></div>
/** The copilot's own light. It moves only while the model works. */
export const Orb = ({ on, busy }: { on: boolean; busy: boolean }) => <div className={`bigorb ${on ? 'on' : ''} ${busy ? 'busy' : ''}`} role="img" aria-label={busy ? 'The AI is working' : on ? 'The AI is ready' : 'No AI is connected'}><i /><i /><i /><span /></div>
/** Security: the newest entries of the access record, each holding the seal of the one before it. */
export const Chain = ({ log }: { log: Any[] }) => <ol className="chain" aria-label="The newest seals">{log.slice(0, 8).reverse().map((e, i) => <li key={e.seq} className={e.outcome === 'blocked' ? 'bad' : ''} style={css({ '--i': i })}><KeyRound size={13} /><code>{String(e.hash).slice(0, 6)}</code></li>)}</ol>
/** Roles: a punch card. A filled hole is a thing this role may do. */
export const Card = ({ actions, roles, mine }: { actions: Any[]; roles: Record<string, string>; mine: string }) => <ul className="punch" aria-label="What each role may do">{['counsellor', 'lead', 'manager'].map((r) => <li key={r} className={r === mine ? 'mine' : ''}><small>{roles[r]}</small><span>{actions.map((a) => <i key={a.key} className={a[r] ? 'on' : ''} />)}</span><b>{actions.filter((a) => a[r]).length}</b></li>)}</ul>
/** Attack tests: one shield for each attack. */
export const Shields = ({ all }: { all: { id: string; state: 'idle' | 'now' | 'ok' | 'bad' }[] }) => <div className="shields" role="img" aria-label={`${all.filter((a) => a.state === 'ok').length} of ${all.length} attacks were stopped`}>{all.map((a) => <span key={a.id} className={a.state}>{a.state === 'bad' ? <ShieldAlert size={24} /> : <ShieldCheck size={24} />}</span>)}</div>
