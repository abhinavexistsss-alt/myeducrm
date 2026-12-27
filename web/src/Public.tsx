import { useEffect, useRef, useState } from 'react'
import { Send } from 'lucide-react'
import { plain } from './api'
import { time } from './ui'
import { Silk } from './Live'

const Field = ({ label, children }: any) => <label className="field"><span>{label}</span>{children}</label>
export function PublicChat({ intake }: { intake: string }) {
  const [at, setAt] = useState<{ institution: string; programmes: string[]; open: boolean; pretend: boolean } | null>(null), name = at?.institution, [bad, setBad] = useState(''), [v, setV] = useState(sessionStorage.getItem(`chat:${intake}`) ?? ''), [msgs, setMsgs] = useState<any[]>([]), [t, setT] = useState(''), [busy, setBusy] = useState(false), end = useRef<HTMLDivElement>(null)
  const [f, set] = useState({ name: '', phone: '', programme: '', message: '' })
  useEffect(() => { plain('GET', `/api/public/${encodeURIComponent(intake)}`).then((r) => { setAt(r); set((x) => ({ ...x, programme: r.programmes[0] ?? '' })) }, (e) => setBad(e.message)) }, [intake])
  const pull = async () => { try { setMsgs((await plain('GET', '/api/public-chat', undefined, { 'x-visitor': v })).messages) } catch (e: any) { if (e.status === 401) { sessionStorage.removeItem(`chat:${intake}`); setV('') } } }
  useEffect(() => { if (!v) return; void pull(); const i = setInterval(() => { if (!document.hidden) void pull() }, 3000); return () => clearInterval(i) }, [v])
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [msgs.length])
  const act = async (fn: () => Promise<void>) => { setBusy(true); setBad(''); try { await fn() } catch (e: any) { setBad(e.message) } setBusy(false) }
  if (!name) return <main className="public"><Silk /><div className="chatbox"><p className="pad">{bad || 'Opening chat'}</p></div></main>
  return <main className="public"><Silk /><div className="chatbox"><header><h1>{name}</h1><p className="soft">Admissions chat</p></header>
    {!at!.open ? <p className="pad">Enquiries are not open yet. Please come back soon.</p> : !v ? <form className="pad" onSubmit={(e) => { e.preventDefault(); void act(async () => { const r = await plain('POST', `/api/public/${encodeURIComponent(intake)}/enquiry`, f); sessionStorage.setItem(`chat:${intake}`, r.visitor); setV(r.visitor) }) }}>
      {at!.pretend && <p className="soft">Demo page. Please use made-up details, such as 55000 12345.</p>}
      <Field label="Your name"><input required maxLength={80} value={f.name} onChange={(e) => set({ ...f, name: e.target.value })} /></Field><Field label="Mobile number"><input required inputMode="tel" maxLength={20} value={f.phone} onChange={(e) => set({ ...f, phone: e.target.value })} /></Field>
      {at!.programmes.length > 0 && <Field label="Course"><select value={f.programme} onChange={(e) => set({ ...f, programme: e.target.value })}>{at!.programmes.map((p) => <option key={p}>{p}</option>)}</select></Field>}<Field label="Your question"><textarea required rows={3} maxLength={1000} value={f.message} onChange={(e) => set({ ...f, message: e.target.value })} /></Field>
      {bad && <p className="error" role="alert">{bad}</p>}<button className="btn main wide" disabled={busy}>Start chat</button></form>
      : <><ol aria-live="polite">{msgs.map((m) => <li key={m.id} className={m.direction}><p>{m.body}</p><time>{time(m.at)}</time></li>)}{msgs.every((m) => m.direction === 'in') && <li className="wait">A counsellor will reply here.</li>}<div ref={end} /></ol>
        <form className="send" onSubmit={(e) => { e.preventDefault(); if (t.trim()) void act(async () => { await plain('POST', '/api/public-chat', { message: t }, { 'x-visitor': v }); setT(''); await pull() }) }}><input aria-label="Message" placeholder="Write a message" maxLength={1000} value={t} onChange={(e) => setT(e.target.value)} /><button className="btn main" aria-label="Send" disabled={busy || !t.trim()}><Send size={17} /></button></form>{bad && <p className="error" role="alert">{bad}</p>}</>}
  </div></main>
}
