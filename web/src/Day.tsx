import { useState } from 'react'
import { ArrowRight, ArrowUpRight, Check, CornerDownRight, Hourglass, ListChecks, Phone, Quote, Send, Sparkles, TriangleAlert, CalendarClock, ListTodo, WandSparkles } from 'lucide-react'
import { Ico } from './Hero'
import { api } from './api'
import { Avatar, CH, Dial, Empty, Hint, Loading, Problem, Ring, TONE, Tag, ago, Hidden, land, time, unsent, when, useBusy, useChannels, useLoad, useShell } from './ui'

type Any = any
const hour = () => new Date(Date.now() + 330 * 60000).getUTCHours()
export const greeting = () => (hour() < 12 ? 'Good morning' : hour() < 17 ? 'Good afternoon' : 'Good evening')
export const actName = (by: string) => (by === 'call' ? 'Call' : by === 'message' ? 'Review' : 'Open')

/** The sentence that opens a day, as buttons. Each one opens exactly the students it counts. */
export function Alerts({ d }: { d: Any }) {
  const { show } = useShell()
  if (!d.alerts.length) return <p className="say">Nobody is waiting for you.</p>
  return <ul className="alerts">{d.alerts.map((a: Any) => <li key={a.group} data-g={a.group}><button onClick={() => show({ group: a.group })}><b className="n">{a.n}</b><span>{a.text}</span><ArrowRight size={17} /></button></li>)}</ul>
}
export function Day() {
  const { go, show, bump, me, receipt } = useShell(), ways = useChannels(), { data: d, error, reload } = useLoad<Any>(() => api.get('/queue'), [bump]), [busy, run] = useBusy(), [hidden, setHidden] = useState('')
  if (error && !d) return <Problem error={error} retry={reload} />
  if (!d) return <Loading rows={6} />
  const up = d.up, late = d.counts.late, rows = d.students.filter((s: Any) => s.by !== 'none'), first = up?.name.split(' ')[0]
  const chat = up?.channel === 'webchat', way = ways.of(up?.channel)
  // Words the counsellor already typed for this student go out instead of the prepared message, and are then forgotten.
  const slot = `${me.id}:${up?.id}`, typed = unsent.get(slot)?.trim(), mine = typed && typed !== up?.draft ? typed : ''
  const send = (sure = false) => run(async () => { const r = await api.post(`/students/${up.id}/messages`, { channel: up.channel, body: mine || up.draft, closes: up.closes, ...(sure ? {} : { check: true }) }); if (r.hidden) { setHidden(r.hidden); return } setHidden(''); if (r.status !== 'failed') unsent.delete(slot); receipt(r); await reload(); land('.up h2') })
  return <div className="grid rise">
    <section className="card c7 speaks" data-tour="alerts"><header><div><h2>What needs you <Hint k="alerts" /></h2><small>From your {d.total} active students, by fixed rules</small></div></header><Alerts d={d} />
      <div className="chips"><button className="chip" onClick={() => show({ group: 'active' })}><ListChecks size={16} />All {d.total} students</button>{d.pool > 0 && <button className="chip" data-tip="pool" onClick={() => go('waiting')}><Hourglass size={16} />{d.pool} without a counsellor</button>}<button className="chip" data-tip="plan" onClick={() => go('copilot')}><Sparkles size={16} />Plan my day with AI</button></div></section>
    <section className="card c5 up" data-tour="up" aria-label="Your next step">{up ? <><div className="who"><Avatar name={up.name} size={46} /><div className="grow"><h2>{up.title}</h2><small>{up.name}, {up.programme}</small></div><Tag kind={up.kind} /></div>
      <p className="evidence">{up.question ? <Quote size={15} /> : <CornerDownRight size={15} />}<span>{up.question ? <>“{up.question}” <span className="soft">{up.why}</span></> : up.why}</span></p>
      {up.by === 'message' ? <>{mine && <p className="soft">Your own reply, not sent yet. <button className="link" onClick={() => { unsent.delete(slot); setHidden(''); void reload() }}>Use the prepared message</button></p>}<p className="draft">{mine || up.draft}</p>{!mine && <small>From approved answers and fixed rules, not from AI.</small>}{hidden && <Hidden text={hidden} busy={busy} send={() => send(true)} back={() => go(`student/${up.id}`)} />}</> : up.points[0] && <p className="draft">{up.points[0].say}</p>}
      {up.by === 'message' && !chat && !way.usable && <p className="soft"><TriangleAlert size={14} /> {way.why}</p>}
      <div className="pair">{up.by === 'message' && !chat && way.usable ? <><button className="btn main" disabled={busy} data-tip="sendnow" onClick={() => send()}><Send size={16} />Send on {CH[up.channel].label}</button><button className="btn quiet" data-tip="open" onClick={() => go(`student/${up.id}`)}>Open first</button></> : <button className="btn main" data-tip="open" onClick={() => go(`student/${up.id}`)}>{up.by === 'call' ? <Phone size={16} /> : null}Open {first}{up.by === 'call' ? ' and call' : ''}</button>}</div></> : <Empty title="Nobody is waiting for you">New messages and planned calls appear here by themselves.</Empty>}</section>
    <button className="glow c3" data-tip="helped" onClick={() => show({ group: 'todo' })}><header><span className="lab">Helped today</span><span className="go"><ArrowUpRight size={17} /></span></header><Dial value={d.today.helped} of={d.today.helped + d.todo} label={`${d.today.helped} students helped, ${d.todo} still to do`} /><footer>{d.todo} still to do</footer></button>
    <button className="glow hot c3" data-tip="lategroup" onClick={() => show({ group: 'late' })}><header><span className="lab">Late</span><span className="go"><ArrowUpRight size={17} /></span></header><Dial value={late} of={Math.max(d.todo, 1)} label={`${late} of ${d.todo} are late`} /><footer>{late ? `${late === 1 ? 'promise' : 'promises'} past the time` : 'Nothing is late'}</footer></button>
    <DayLine plan={d.plan} n={d.planned} />
    <section className="card c8" id="mylist" data-tour="list"><header><Ico i={ListTodo} h={250} /><div><h2>My priority list <Hint k="list" /></h2><small>Most urgent first, with the reason for each</small></div>{d.todo > rows.length && <button className="btn small" onClick={() => show({ group: 'todo' })}>Show all {d.todo}</button>}</header>
      {rows.length ? <ul className="rows">{rows.map((s: Any) => <StudentRow key={s.id} s={s} />)}</ul> : <Empty title="Nothing here">You are up to date.</Empty>}</section>
    <Feed runs={d.runs} total={d.today.auto} />
  </div>
}
export function StudentRow({ s, owner }: { s: Any; owner?: boolean }) {
  const { go } = useShell()
  return <li><button className="row" onClick={() => go(`student/${s.id}`)}><Ring state={TONE[s.kind]?.[0]} /><span className="t"><b>{s.title}</b><small>{s.name}{s.programme ? `, ${s.programme}` : ''}{owner && s.owner ? `. With ${s.owner.split(' ')[0]}` : ''}. {s.reason}</small></span><Tag kind={s.kind} /><span className={`btn small ${s.by === 'none' ? 'quiet' : ''}`} aria-hidden>{actName(s.by)}</span></button></li>
}
export function Feed({ runs, total, className = 'c4' }: { runs: Any[]; total?: number; className?: string }) {
  const { go } = useShell(), [all, set] = useState(false), xs = all ? runs : runs.slice(0, 6)
  return <section className={`card ${className}`} data-tour="auto"><header><Ico i={WandSparkles} h={148} /><div data-tip="auto" tabIndex={0}><h2>Done for you</h2><small>{total ? `${total} ${total === 1 ? 'thing' : 'things'} today, without a click` : 'What EduCRM did by itself today'}</small></div></header>
    {runs.length ? <ul className="feed">{xs.map((r) => <li key={r.id}><Check size={16} strokeWidth={2.4} />{r.student_id ? <button className="grow" onClick={() => go(`student/${r.student_id}`)}>{r.text}</button> : <span className="grow">{r.text}</span>}<time dateTime={r.at}>{ago(r.at)}</time></li>)}</ul> : <Empty title="Nothing yet today">When EduCRM shares out a student or plans a call again, it says so here.</Empty>}
    {runs.length > 6 && <button className="link" onClick={() => set(!all)}>{all ? 'Show fewer' : `Show all ${runs.length}`}</button>}</section>
}
/** Today from 9 am to 9 pm, with a marker for now. Cards that would overlap move to a second line. */
function DayLine({ plan, n }: { plan: Any[]; n: { past: number; ahead: number } }) {
  const { go } = useShell(), now = Date.now(), ist = (t: number) => { const d = new Date(t + 330 * 60000); return d.getUTCHours() + d.getUTCMinutes() / 60 }, h = ist(now), from = Math.max(6, Math.min(9, Math.floor(h))), to = Math.max(21, Math.ceil(h + 1)), pct = (x: number) => Math.max(0, Math.min(100, ((x - from) / (to - from)) * 100))
  const day = (t: number) => Math.floor((t + 330 * 60000) / 864e5), today = plan.filter((p) => day(+new Date(p.at)) === day(now)), ends = [-99, -99]
  const next = plan.find((p) => +new Date(p.at) > now), past = plan.filter((p) => +new Date(p.at) < now)
  const placed = today.map((p) => { const x = Math.min(pct(ist(+new Date(p.at))), 74), line = x > ends[0] + 27 ? 0 : 1; ends[line] = x; return { ...p, x, line } })
  return <section className="card c6"><header><Ico i={CalendarClock} h={262} /><div data-tip="day" tabIndex={0}><h2>Today</h2><small>{n.past + n.ahead ? `${n.past ? `${n.past} past the time, ` : ''}${n.ahead} still ahead` : 'No timed promises today'}</small></div></header>
    <div className="line not-small">{placed.map((p) => <button key={p.id} className={`event ${+new Date(p.at) < now ? 'late' : ''}`} style={{ left: `${p.x}%`, top: p.line * 44 - 4 }} aria-label={`${p.name}, ${p.text}, ${time(p.at)}`} onClick={() => go(`student/${p.id}`)}><span className="clip">{p.name}</span></button>)}<i className="dots" /><span className="now" style={{ left: `${pct(h)}%` }}><span>Now {time(new Date(now).toISOString())}</span></span>{[0, 0.25, 0.5, 0.75, 1].map((f) => { const x = Math.round(from + (to - from) * f); return <span key={f} className="hr" style={{ left: `${3 + pct(x) * 0.94}%` }}>{((x + 11) % 12) + 1} {x < 12 || x === 24 ? 'am' : 'pm'}</span> })}</div>
    {(next ?? past[0]) ? (() => { const p = next ?? past[0]; return <button className="tile lift row" style={{ margin: 0, width: '100%' }} onClick={() => go(`student/${p.id}`)}><span className="tag info n">{day(+new Date(p.at)) === day(now) ? time(p.at) : when(p.at)}</span><span className="t"><b className="clip">{next ? 'Next: ' : 'Past the time: '}{p.text}</b><small>{p.name}</small></span><ArrowRight size={18} /></button> })() : <p className="soft">When a student asks for a call, or you write “I will call tomorrow at 5”, it is added here.</p>}</section>
}
