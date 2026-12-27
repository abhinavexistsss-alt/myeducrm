import { Component, StrictMode, Suspense, lazy, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Bell, Check, CircleAlert, Compass, LifeBuoy, LogOut, MessageCircleQuestion, MousePointerClick, Sparkles, UserPlus, X, Eye, EyeOff, ArrowRight, Wifi, Laptop, EyeClosed } from 'lucide-react'
import { ThemeButton, ThemePick } from './theme'
import { Clock, Silk, Threads } from './Live'
import '@fontsource-variable/geist/wght.css'
import '@fontsource-variable/doto/wght.css'
import './styles.css'
import { ApiError, api, begin, device, enrol, forget, join, signed, startDemo, syncClock } from './api'
import { AskBox } from './Ask'
import { Day, greeting } from './Day'
import { Student } from './Student'
import { AddStudent, Students } from './Students'
import { AiPill } from './Think'
import { Tips, Tour, TOURS } from './guide'
import { pagesFor } from './pages'
import { carry, Avatar, CH, Dialog, Empty, Trouble, Field, Loading, Mark, Menu, Ring, STATUS, Seg, Shell, ago, day, useShell, when, type Ai, type Me, type Sent, land } from './ui'

const part = (load: () => Promise<any>, name: string) => lazy(() => load().then((m) => ({ default: m[name] })))
const manage = () => import('./Manage'), setup = () => import('./Setup'), office = () => import('./Institution')
const VIEW: Record<string, React.ComponentType> = { day: Day, students: Students, today: part(manage, 'Today'), team: part(manage, 'Team'), automations: part(manage, 'Automations'), answers: part(manage, 'Answers'), waiting: part(() => import('./Desk'), 'Waiting'), results: part(() => import('./Desk'), 'Results'), copilot: part(() => import('./Desk'), 'Copilot'), institution: part(office, 'Institution'), people: part(office, 'People'), roles: part(office, 'Roles'), channels: part(() => import('./Channels'), 'Channels'), ai: part(setup, 'AiSetup'), security: part(setup, 'Security'), 'break-in': part(setup, 'BreakIn') }
const PublicChat = lazy(() => import('./Public').then((m) => ({ default: m.PublicChat })))
type State = { at: 'load' } | { at: 'welcome'; why?: string } | { at: 'login' } | { at: 'outside'; why: string } | { at: 'in'; me: Me }

function App() {
  const [st, setSt] = useState<State>({ at: 'load' }), [demo, setDemo] = useState(false)
  const enter = useCallback(async (home = false) => {
    try { const me = await api.get('/me'); if (home) { history.replaceState(null, '', '/'); dispatchEvent(new HashChangeEvent('hashchange')) } setSt({ at: 'in', me }) } catch (e) {
      const c = e instanceof ApiError ? e.code : ''
      if (c === 'signed_out') { if (home) history.replaceState(null, '', '/'); setSt({ at: 'login' }) } else if (c === 'outside_office') setSt({ at: 'outside', why: (e as Error).message }); else if (c === 'device_unknown' || c === 'device_revoked') { if (c === 'device_unknown') await forget(); setSt({ at: 'welcome', why: c === 'device_revoked' ? (e as Error).message : undefined }) } else setSt({ at: 'outside', why: (e as Error).message })
    }
  }, [])
  // An invitation or a setup link always opens its own form, even on a computer that is already in use.
  useEffect(() => { (async () => { try { setDemo((await syncClock()).demo); (await device()) && !/^\/(setup|join|open)$/.test(location.pathname) ? await enter() : setSt({ at: 'welcome' }) } catch (e) { setSt({ at: 'outside', why: (e as Error).message }) } })() }, [enter])
  if (st.at === 'load') return <main className="front opening" aria-busy="true"><h1 className="sr">Opening EduCRM</h1><Mark /></main>
  if (st.at === 'welcome') return <Welcome demo={demo} why={st.why} enter={() => enter(true)} />
  if (st.at === 'login') return <Login demo={demo} enter={enter} />
  if (st.at === 'outside') return <Gate><h2>Student data is closed here</h2><p>{st.why}</p>{demo && <p className="soft">In a real office this stays closed. Because this is a demo, you can make your current network the demo office. The change is recorded.</p>}<div className="pair">{demo && <button className="btn main" onClick={() => signed('POST', '/api/demo/rejoin', {}).then(() => enter(), () => startDemo().then(() => enter(true)))}>Use this network</button>}<button className="btn quiet" onClick={() => location.reload()}>Check again</button></div></Gate>
  return <Office key={st.me.id} first={st.me} enter={enter} />
}

interface Notice { id: string; student_id: string | null; kind: string; text: string; at: string; fresh: boolean }
function Office({ first, enter }: { first: Me; enter: (home?: boolean) => Promise<void> }) {
  const [hash, setHash] = useState(location.hash.slice(1)), [note, setNote] = useState<{ t: string; bad?: boolean } | null>(null), [sent, setSent] = useState<Sent | null>(null), [clash, setClash] = useState(''), timer = useRef<any>(0), [asking, setAsking] = useState<string | null>(null), [adding, setAdding] = useState(false), [bump, setBump] = useState(0), [touring, setTouring] = useState(false), [explain, setExplain] = useState(false), view = useRef<HTMLElement>(null)
  const [ai, setAi] = useState<Ai>(first.ai), [bell, setBell] = useState<{ unread: number; notices: Notice[] }>({ unread: 0, notices: [] }), [own, setOwn] = useState(first), me = useMemo(() => ({ ...own, ai }), [own, ai])
  useEffect(() => { const f = () => setHash(location.hash.slice(1)); addEventListener('hashchange', f); return () => removeEventListener('hashchange', f) }, [])
  const toast = useCallback((t: string, bad?: boolean) => { setNote({ t, bad }); clearTimeout(timer.current); if (!bad) timer.current = setTimeout(() => setNote(null), 5000) }, [])
  const go = useCallback((p: string) => { location.hash = p }, []), touch = useCallback(() => setBump((x) => x + 1), [])
  const fail = useCallback((e: unknown) => { const c = e instanceof ApiError ? e.code : ''; if (c === 'signed_out' || c === 'device_revoked') void enter(); else if (c === 'outside_office') toast('Outside the office network. Student data is closed.', true); else if (c === 'conflict' || c === 'version') setClash((e as Error).message); else { toast((e as Error).message, true); if (c === 'taken') touch() } }, [enter, toast, touch])
  // One small question every few seconds: has anything changed that I may see? Pages load again only when the answer is yes.
  const stamp = useRef('')
  useEffect(() => {
    let stop = false, t: any
    const ask = async () => { if (!document.hidden) try { const r = await api.get('/pulse'); if (stop) return; setBell((b) => (b.unread === r.unread && b.notices[0]?.id === r.notices[0]?.id ? b : { unread: r.unread, notices: r.notices })); setAi((a) => (JSON.stringify({ ...a, seen: 0 }) === JSON.stringify({ ...r.ai, seen: 0 }) ? a : r.ai)); if (stamp.current && stamp.current !== r.stamp) touch(); stamp.current = r.stamp } catch (e) { if (e instanceof ApiError && ['signed_out', 'device_revoked', 'outside_office'].includes(e.code)) { void enter(); return } } if (!stop) t = setTimeout(ask, 3500) }
    void ask(); const seen = () => { if (!document.hidden) { clearTimeout(t); void ask() } }; document.addEventListener('visibilitychange', seen)
    return () => { stop = true; clearTimeout(t); document.removeEventListener('visibilitychange', seen) }
  }, [])
  const mine = useMemo(() => pagesFor(me), [me]), [path, query = ''] = hash.split('?'), [p, arg] = path.split('/'), home = me.role === 'counsellor' ? 'day' : 'today', at = mine.find((x) => x.key === p), page = p === 'student' && arg ? 'student' : at ? p : home, title = at?.name(me.role) ?? '', name = me.name.split(' ')[0]
  const show = useCallback((f: Record<string, string | boolean | undefined>) => go(`students?${new URLSearchParams(Object.entries(f).flatMap(([k, v]) => (v ? [[k, v === true ? '1' : v]] : [])))}`), [go]), receipt = useCallback((s: Sent) => { setNote(null); setSent(s) }, [])
  const shell = useMemo(() => ({ me, can: (x: string) => me.can.includes(x), toast, go, fail, bump, touch, show, receipt, ask: (q = '') => setAsking(q), add: () => setAdding(true) }), [me, toast, go, fail, bump, touch, show, receipt])
  useEffect(() => { const k = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setAsking((x) => (x === null ? '' : null)) } }; addEventListener('keydown', k); return () => removeEventListener('keydown', k) }, [])
  // A new programme, team or permission reaches every form at once, without loading the page again.
  useEffect(() => { if (!bump) return; let on = true; api.get('/me').then((x: Me) => { if (!on) return; const { ai: _, ...rest } = x; setOwn((o) => (JSON.stringify({ ...o, ai: 0 }) === JSON.stringify({ ...rest, ai: 0 }) ? o : x)) }, () => {}); return () => { on = false } }, [bump])
  const trouble = useMemo(() => ({ text: note?.bad ? note.t : '', clear: () => setNote((n) => (n?.bad ? null : n)) }), [note]), toasts = useRef<HTMLDivElement>(null)
  // A message must stay in front of an open form, so it is lifted above everything each time it changes.
  useLayoutEffect(() => { const x = toasts.current; if (!x) return; if (x.matches(':popover-open')) x.hidePopover(); if (note || explain) x.showPopover() }, [note, explain])
  const begun = useRef(true)
  useEffect(() => { document.title = `${page === 'student' ? 'Student' : title || (home === 'day' ? 'My day' : 'Today')} | EduCRM`; view.current?.scrollTo(0, 0); if (begun.current) { begun.current = false; return } if (!touring) view.current?.focus({ preventScroll: true }) }, [page, arg, query])
  // The first visit shows this person's own way of working, once.
  useEffect(() => { const k = `educrm-tour-${me.role}`; if (!localStorage.getItem(k) && (me.open || me.sandbox)) { const t = setTimeout(() => { localStorage.setItem(k, '1'); setTouring(true) }, 900); return () => clearTimeout(t) } }, [])
  const swap = async (role: string) => { if (role === me.role) return; try { await api.post('/demo/role', { role }); await enter(true) } catch (e) { fail(e) } }
  const endTour = useCallback(() => { setTouring(false); go(''); land('.up h2, #main') }, [go]), stopExplain = useCallback(() => setExplain(false), []), rail = mine.filter((r) => !r.group), Page = VIEW[page], inside = at?.group === 'institution' || page === 'institution', tabs = mine.filter((x) => x.group || x.key === 'institution')
  return <Shell.Provider value={shell}><Trouble.Provider value={trouble}><div className={`stage ${page === 'student' ? 'in-student' : ''}`}><a className="skip" href="#main" onClick={(e) => { e.preventDefault(); view.current?.focus() }}>Skip to content</a>
    {me.sandbox ? <div className="strip" role="region" aria-label="Practice office"><span>Practice office<span className="long">. Every student is made up. Real staff cannot switch roles like this.</span></span><Seg label="View as" value={me.role} set={swap} options={[['counsellor', 'Counsellor'], ['lead', 'Team Lead'], ['manager', 'Manager']]} /></div>
      : me.pretend ? <div className="strip" role="region" aria-label="Test institution"><span>Test institution<span className="long">. The students are made up, and no message leaves EduCRM.</span></span></div>
      : !me.open && <div className="strip" role="region" aria-label="Not open yet"><span>Not open yet<span className="long">. Your enquiry page opens when the setup is complete.</span></span>{me.can.includes('setup') && page !== 'institution' && <button className="btn small" onClick={() => go('institution')}>Continue the setup</button>}</div>}
    <div className="app" data-page={page}><nav className="rail" aria-label="Main"><Mark /><ul>{rail.map(({ key: k, name: n, icon: I }, i) => { const on = page === k || (k === 'institution' && inside) || (k === 'students' && page === 'student'); return <li key={k} className={i > 3 && k !== 'institution' ? 'not-small' : ''}><a href={`#${k === home ? '' : k}`} data-tour={`nav-${k}`} aria-current={on ? 'page' : undefined}><i><I size={20} strokeWidth={on ? 2.1 : 1.8} /></i>{n(me.role)}</a></li> })}<li className="add-small"><button className="side" onClick={() => setAdding(true)}><i><UserPlus size={20} strokeWidth={1.8} /></i>Add</button></li></ul>
      <div className="foot"><button className="side" data-tip="add" onClick={() => setAdding(true)}><i><UserPlus size={20} strokeWidth={1.8} /></i>Add</button><AccountMenu enter={enter} end={false} /></div></nav>
      <div className="frame"><header className="top"><div className="title">{page === home ? <><small>{day(new Date().toISOString())}, {me.team ? `${me.team} team` : me.institution}</small><h1>{greeting()}, {name}</h1></> : page === 'student' ? <h2>{me.role === 'counsellor' ? 'My students' : 'Student'}</h2> : <h1>{inside ? 'Institution' : title}</h1>}</div>
        <span className="not-small"><AiPill /></span>
        <button className="askbar" data-tour="askbar" data-tip="askbar" onClick={() => setAsking('')}><Sparkles size={17} /><span className="label">Ask or find anything</span><kbd aria-hidden>⌘K</kbd></button>
        <Menu label="Guide" tip="guide" className="icon white" button={<LifeBuoy size={19} />}><button onClick={() => setTouring(true)}><Compass size={18} />Show me how I work here</button><button onClick={() => setExplain(true)}><MousePointerClick size={18} />Explain buttons</button><button onClick={() => setAsking('how do I ')}><MessageCircleQuestion size={18} />Ask how to do something</button></Menu>
        <span className="not-small"><ThemeButton /></span><Notices {...bell} read={() => { if (bell.unread) { setBell({ ...bell, unread: 0 }); void api.post('/notices/read').catch(() => {}) } }} /><span className="only-small"><AccountMenu enter={enter} end /></span></header>
        <main ref={view} id="main" tabIndex={-1} className={`view ${page === 'student' ? 'fit' : ''}`}>{inside && tabs.length > 1 && <nav className="subnav" aria-label="Institution">{tabs.map((x) => <a key={x.key} href={`#${x.key}`} aria-current={page === x.key ? 'page' : undefined} ref={page === x.key ? (e) => { const n = e?.parentElement; if (e && n) n.scrollLeft = e.offsetLeft - n.offsetLeft - 60 } : undefined}>{x.key === 'institution' ? 'Setup' : x.name(me.role)}</a>)}</nav>}<Suspense fallback={<Loading rows={5} />}>{page === 'student' ? <Student id={arg} /> : <Page key={page === 'students' ? query : page} />}</Suspense></main></div></div>
    {asking !== null && <AskBox start={asking} student={page === 'student' ? arg : undefined} close={() => setAsking(null)} tour={() => setTouring(true)} />}{adding && <AddStudent onClose={() => setAdding(false)} />}
    {clash && <Dialog title="Somebody changed this first" onClose={() => { setClash(''); touch() }}><div className="stack"><p>{clash}</p><footer><button className="btn main" autoFocus onClick={() => { setClash(''); touch() }}>Show me the current record</button></footer></div></Dialog>}
    {touring && <TourWithStudent end={endTour} />}<Tips explain={explain} done={stopExplain} />{sent && <Receipt s={sent} close={() => setSent(null)} />}
    <div ref={toasts} popover="manual" className="toasts" role="status" aria-live="polite">{explain ? <p data-stop-explain><MousePointerClick size={17} />Tap anything with a dashed outline.<button data-stop-explain onClick={stopExplain}>Done</button></p> : note && !(note.bad && document.querySelector('dialog[open]:not(.spot)')) && <p className={note.bad ? 'bad' : ''}>{note.bad ? <CircleAlert size={18} /> : <Check size={18} />}{note.t}{note.bad && <button onClick={() => setNote(null)}>Close</button>}</p>}</div>
  </div></Trouble.Provider></Shell.Provider>
}
/** After every message: who it went to, through which account, what is really known, and what happens next. */
function Receipt({ s, close }: { s: Sent; close: () => void }) {
  const [tone, word] = STATUS[s.status] ?? ['', s.status], bad = s.status === 'failed' || s.status === 'unsure'
  useEffect(() => { if (bad) return; const t = setTimeout(close, 9000); return () => clearTimeout(t) }, [s])
  return <aside className="receipt" role={bad ? 'alert' : 'status'} aria-label="What happened to your message"><header><span className={`tag ${tone}`}>{word}</span><b className="grow clip">{s.channel === 'call' ? 'Call' : CH[s.channel].label} to {s.student}</b><button className="icon tiny" aria-label="Close" onClick={close}><X size={16} /></button></header>
    {s.error && <p>{s.error}</p>}<p className={s.error ? 'soft' : ''}>{s.next}</p>
    <dl><div><dt>To</dt><dd>{s.to || 'This chat window'}</dd></div><div><dt>Through</dt><dd>{s.provider}{s.account ? `, ${s.account}` : ''}</dd></div>{s.ref && <div><dt>Message number</dt><dd className="clip">{s.ref}</dd></div>}{s.planned && <div><dt>Added to your list</dt><dd>{s.planned.text}, {when(s.planned.due)}</dd></div>}</dl></aside>
}
function TourWithStudent({ end }: { end: () => void }) {
  const { me } = useShell(), [id, setId] = useState<string | null | undefined>(undefined)
  useEffect(() => { api.get('/queue').then((d) => setId(d.up?.id ?? d.students[0]?.id ?? null), () => setId(null)) }, [])
  if (id === undefined) return null
  return <Tour stops={TOURS[me.role].filter((s) => s.page !== 'student' || id)} student={id ?? undefined} end={end} />
}
function AccountMenu({ enter, end }: { enter: () => Promise<void>; end: boolean }) {
  const { me, go } = useShell(), more = pagesFor(me).filter((x) => !x.group && x.key !== 'institution').slice(4)
  return <Menu label={`${me.name}, more`} className="icon" end={end} button={<Avatar name={me.name} size={40} />}><div style={{ padding: '9px 13px 8px' }}><b>{me.name}</b><small style={{ display: 'block' }}>{me.role_name}, {me.team ? `${me.team} team` : me.institution}</small>{me.role === 'counsellor' && me.lead && <small style={{ display: 'block' }}>Team Lead: {me.lead}</small>}</div>
    <ThemePick />{end && more.map((x) => <button key={x.key} onClick={() => go(x.key)}><x.icon size={18} />{x.name(me.role)}</button>)}{me.role !== 'manager' && <button onClick={() => go('roles')}><UserPlus size={18} />What my role may do</button>}
    <button onClick={async () => { try { await api.post('/logout') } catch { /* Already signed out. */ } location.hash = ''; void enter() }}><LogOut size={18} />Sign out</button></Menu>
}
/** What concerns this person: a new student, one that moved away, a late first reply, a message that did not arrive. */
function Notices({ unread, notices, read }: { unread: number; notices: Notice[]; read: () => void }) {
  const { go } = useShell()
  return <div onClick={read}><Menu label={unread ? `Notices, ${unread} new` : 'Notices'} tip="notices" className="icon white" width={350} button={<><Bell size={19} />{unread > 0 && <i className="count" />}</>}>{notices.length ? notices.map((x) => <button key={x.id} style={{ alignItems: 'flex-start' }} disabled={!x.student_id} onClick={() => x.student_id && go(`student/${x.student_id}`)}><Ring state={x.fresh ? 'late' : 'good'} /><span className="grow" style={{ fontSize: '.9rem', lineHeight: 1.4 }}>{x.text}<small style={{ display: 'block' }}>{ago(x.at)}</small></span></button>) : <Empty title="No notices yet">You are told here when a student is given to you or moved, and when something is late.</Empty>}</Menu></div>
}
const Brand = () => <span className="brand"><Mark />EduCRM</span>
/** Every page outside the office stands in front of the same moving silk. */
const Front = ({ children, say, className = '' }: { children: ReactNode; say?: ReactNode; className?: string }) => <main className={`front ${say ? '' : 'alone'} ${className}`}><Silk /><header><Brand /><ThemeButton className="icon frost" /></header>{say && <section className="front-say">{say}</section>}<div className="frost panel">{children}</div></main>
const Gate = ({ children }: { children: ReactNode }) => <Front><div className="stack">{children}</div></Front>
/** A password that can be checked before it is sent. */
function Secret(p: React.InputHTMLAttributes<HTMLInputElement>) { const [see, set] = useState(false); return <span className="secret"><input {...p} type={see ? 'text' : 'password'} /><button type="button" className="icon tiny" aria-label={see ? 'Hide the password' : 'Show the password'} aria-pressed={see} onClick={() => set(!see)}>{see ? <EyeOff size={17} /> : <Eye size={17} />}</button></span> }
const Promises = () => <ul className="promises"><li><Laptop size={16} />Registered computers only</li><li><Wifi size={16} />Office network only</li><li><EyeClosed size={16} />Phone numbers stay hidden</li></ul>

type Way = 'demo' | 'join' | 'code' | 'setup'
function Welcome({ demo, why, enter }: { demo: boolean; why?: string; enter: () => Promise<void> }) {
  const [busy, setBusy] = useState(false), [bad, setBad] = useState(''), [way, setWay] = useState<Way>(location.pathname === '/setup' ? 'setup' : location.pathname === '/open' ? 'code' : location.pathname === '/join' || !demo ? 'join' : 'demo'), [v, set] = useState<Record<string, string>>((): Record<string, string> => { const [code, email] = ['/open', '/join', '/setup'].includes(location.pathname) ? location.hash.slice(1).split(',') : []; return code ? { code, email: decodeURIComponent(email ?? '') } : {} }), on = (k: string) => ({ required: true, value: v[k] ?? '', onChange: (e: any) => set({ ...v, [k]: e.target.value }) })
  const act = async (fn: () => Promise<unknown>) => { setBusy(true); setBad(''); try { await fn(); await enter() } catch (e) { setBad((e as Error).message); setBusy(false) } }, turn = (w: Way) => { setWay(w); setBad('') }
  const other: [Way, string][] = [...(demo ? [['demo', 'Open the practice office'] as [Way, string]] : []), ['join', 'I have an invitation'], ['code', 'I have a registration code'], ['setup', 'Set up an institution']], pass = <Field label="Choose a password" hint="At least 10 characters, without your name."><Secret minLength={10} autoComplete="new-password" {...on('password')} /></Field>
  return <Front className={way === 'setup' ? 'tall' : ''} say={<><h1>{way === 'setup' ? 'Set up your admissions office.' : way === 'join' ? 'Join your admissions office.' : 'The next step for every student, already prepared.'}</h1><p>{way === 'setup' ? 'You become its first manager. It starts empty, and it is yours.' : 'Every call, chat and visit in one place. EduCRM tells each counsellor who needs them now, and prepares the reply.'}</p><Threads /><Promises /></>}><div className="stack front-form">
    {why && <p className="error">{why}</p>}
    {way === 'demo' && <><div><h2>Look around first</h2><p className="soft">A practice college with 48 made-up students, ready in seconds. No sign-up.</p></div><button className="btn main big wide" disabled={busy} onClick={() => act(startDemo)}>{busy ? 'Setting up your office' : 'Open the practice office'}<ArrowRight size={18} /></button><p className="soft">This browser becomes a registered device of that college.</p></>}
    {way === 'join' && <><h2>Use your invitation</h2><form className="stack" onSubmit={(e) => { e.preventDefault(); void act(() => join(v.code, v.password)) }}><Field label="Invitation code" hint="Your manager gives you this. It works once, on the office network."><input autoFocus autoComplete="off" placeholder="XXXX-XXXX-XXXX" {...on('code')} /></Field>{pass}<button className="btn main big" disabled={busy}>{busy ? 'Joining' : 'Join'}<ArrowRight size={18} /></button></form></>}
    {way === 'code' && <><h2>Register this computer</h2><form className="stack" onSubmit={(e) => { e.preventDefault(); void act(async () => { await enrol(v.code); if (v.email) sessionStorage.setItem('educrm-email', v.email) }) }}><Field label="Registration code" hint="This registers the computer. You then sign in with your own email and password."><input autoFocus autoComplete="off" placeholder="XXXX-XXXX-XXXX" {...on('code')} /></Field><button className="btn main big" disabled={busy}>{busy ? 'Registering' : 'Register this computer'}<ArrowRight size={18} /></button></form></>}
    {way === 'setup' && <form className="stack" onSubmit={(e) => { e.preventDefault(); void act(() => begin({ code: v.code, institution: v.institution, city: v.city, name: v.name, email: v.email, password: v.password })) }}><h2>About your institution</h2><p className="soft">This computer and this network become the first ones allowed, so do this at the office.</p>
      <Field label="Setup code" hint="From the person who runs the EduCRM server. It works once."><input autoFocus autoComplete="off" placeholder="XXXX-XXXX-XXXX-XXXX" {...on('code')} /></Field><div className="two"><Field label="Institution"><input maxLength={80} {...on('institution')} /></Field><Field label="City"><input maxLength={60} {...on('city')} /></Field><Field label="Your name"><input maxLength={80} autoComplete="name" {...on('name')} /></Field><Field label="Your email"><input type="email" autoComplete="username" {...on('email')} /></Field></div>{pass}<button className="btn main big" disabled={busy}>{busy ? 'Creating it' : 'Create the institution'}<ArrowRight size={18} /></button></form>}
    <p className="error" role="alert">{bad}</p><div className="ways">{other.filter(([k]) => k !== way).map(([k, l]) => <button key={k} className="link" onClick={() => turn(k)}>{l}</button>)}</div></div></Front>
}
function Login({ demo, enter }: { demo: boolean; enter: () => Promise<void> }) {
  const [v, set] = useState({ email: sessionStorage.getItem('educrm-email') ?? '', password: '' }), [bad, setBad] = useState(''), [busy, setBusy] = useState(false)
  return <Front say={<><Clock /><h1>{greeting()}.</h1><p>Your students, and the next step for each one, are ready.</p><Threads /><Promises /></>}><div className="stack front-form"><div><h2>Sign in</h2><p className="soft">This computer is registered.</p></div>
    <form className="stack" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setBad(''); try { await signed('POST', '/api/login', v); await enter() } catch (x) { setBad((x as Error).message) } setBusy(false) }}><Field label="Email"><input type="email" required autoComplete="username" autoFocus={!v.email} value={v.email} onChange={(e) => set({ ...v, email: e.target.value })} /></Field><Field label="Password"><Secret required autoComplete="current-password" autoFocus={!!v.email} value={v.password} onChange={(e) => set({ ...v, password: e.target.value })} /></Field><p className="error" role="alert">{bad}</p><button className="btn main big" disabled={busy}>{busy ? 'Signing in' : 'Sign in'}<ArrowRight size={18} /></button></form>
    <div className="ways"><button className="link" onClick={() => { location.href = '/join' }}>I have an invitation or a new password code</button>{demo && <button className="link" disabled={busy} onClick={async () => { setBusy(true); try { await startDemo(); await enter() } catch (x) { setBad((x as Error).message) } setBusy(false) }}>Start a new practice office instead</button>}</div></div></Front>
}
/** After a new version is released, an open page still asks for the old files. Loading the page again fetches the new ones. Once a minute at most, so it can never loop. */
addEventListener('vite:preloadError', (e) => { let last = 0; try { last = Number(sessionStorage.getItem('educrm-renewed') ?? 0); if (Date.now() - last > 60_000) sessionStorage.setItem('educrm-renewed', String(Date.now())) } catch { return } if (Date.now() - last > 60_000) { e.preventDefault(); carry(); location.reload() } })
/** A fault in one page must never leave an empty screen. */
class Safe extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false }
  static getDerivedStateFromError() { return { broken: true } }
  render() { return this.state.broken ? <Gate><div role="alert"><h2>This page did not open</h2><p className="soft">Your saved work is safe. Load EduCRM again to continue.</p></div><button className="btn main" onClick={() => location.reload()}>Load again</button></Gate> : this.props.children }
}
const chat = location.pathname.match(/^\/chat\/([\w-]+)$/)
createRoot(document.getElementById('root')!).render(<StrictMode><Safe>{chat ? <Suspense><PublicChat intake={chat[1]} /></Suspense> : <App />}</Safe></StrictMode>)
