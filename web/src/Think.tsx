import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { ArrowRight, Check, Cpu, Sparkles } from 'lucide-react'
import { api } from './api'
import { activity, onDevice, think, type Result, type Step } from './ai'
import { Menu, Ring, ago, useShell } from './ui'

/** Whether an AI answer is possible for this person now: a connected office computer, or a model on this computer that the manager allows. */
export const useReady = () => { const { me } = useShell(); return me.ai.connected || (me.ai.device && onDevice()) }
export function useAi() {
  const [step, setStep] = useState<Step | null>(null), [out, setOut] = useState<Result | null>(null), gone = useRef(false)
  useEffect(() => { gone.current = false; return () => { gone.current = true } }, [])
  const run = useCallback(async (body: Parameters<typeof think>[0]) => { setOut(null); try { const r = await think(body, (s) => { if (!gone.current) setStep(s) }); if (!gone.current) setOut(r); return r } catch { return null } }, [])
  return { step, out, run, busy: !!step && ['preparing', 'sending', 'generating'].includes(step.stage), clear: () => { setStep(null); setOut(null) } }
}
export const TASK: Record<string, string> = { note: 'Reading a note', ask: 'Answering a question', brief: 'Preparing the next conversation', draft: 'Writing a message', college: 'Reading approved answers', team: 'Reading team figures', day: 'Planning the day', order: 'Finding where help is needed', test: 'Testing the model', install: 'Downloading a model', remove: 'Removing a model' }
const PATH: [Step['stage'], (s: Step) => string][] = [
  ['preparing', () => 'Preparing the context you are allowed to see'],
  ['sending', (s) => (s.ahead ? `Waiting for the AI computer, ${s.ahead} ahead` : 'Sending the task without phone numbers or emails')],
  ['generating', (s) => (s.words ? `Writing, ${s.words} words so far` : 'The model is reading')],
  ['waiting', () => 'Checked against the record. Waiting for you'],
]
/** Shows the real steps of one AI task: what runs, where, and how far it is. There is no percentage, because a model does not know one. */
export function Steps({ step, retry, children }: { step: Step | null; retry?: () => void; children?: ReactNode }) {
  const [now, tick] = useState(Date.now()), on = !!step && ['preparing', 'sending', 'generating'].includes(step.stage)
  useEffect(() => { if (!on) return; const t = setInterval(() => tick(Date.now()), 200); return () => clearInterval(t) }, [on])
  if (!step) return null
  const at = PATH.findIndex(([k]) => k === step.stage), secs = (step.seconds && !on ? step.seconds : Math.max(0, now - step.began) / 1000).toFixed(1)
  if (step.stage === 'failed') return <div className="tile aijob" role="alert"><header><Cpu size={16} /><b>The AI did not finish</b></header><p>{step.error}</p><p className="soft">Your work is safe. You can go on without the AI.</p>{retry && <button className="btn small" onClick={retry}>Try the AI again</button>}</div>
  return <div className="tile aijob" role="status"><header><Cpu size={16} /><b className="grow">{TASK[step.task] ?? 'Working'}</b><time className="n">{secs} s</time></header><small>{step.machine === 'Practice mode' ? 'Demo AI. Prepared answers, no model runs.' : <>{step.label} on {step.machine === 'This computer' ? 'this computer' : step.machine}</>}</small>
    <ol>{PATH.map(([k, say], i) => <li key={k} className={i < at || at < 0 ? 'done' : i === at ? (on ? 'now' : 'done') : ''}>{i < at || at < 0 || (i === at && !on) ? <Check size={13} strokeWidth={3} /> : <i />}{i <= at || at < 0 ? say(i === at ? step : { ...step, ahead: 0, words: step.words }) : PATH[i][1]({ ...step, ahead: 0, words: 0 })}</li>)}</ol>{children}</div>
}
/** Asks the server which students each line speaks about. The links are looked up, never written by the AI. */
export function useWhere(lines: string[]) {
  const [at, setAt] = useState<{ key: string; lines: { label: string; to: string }[][] }>({ key: '', lines: [] }), key = lines.join('\n')
  useEffect(() => { if (!key) return; let on = true; api.post('/copilot/where', { lines: lines.slice(0, 20).map((x) => x.slice(0, 600)) }).then((r) => { if (on) setAt({ key, lines: r.lines }) }, () => {}); return () => { on = false } }, [key])
  return (i: number) => (at.key === key ? at.lines[i] ?? [] : [])
}
export const Links = ({ to, go }: { to: { label: string; to: string }[]; go: (p: string) => void }) => to.length ? <span className="chips">{to.map((x) => <button key={x.to} className="chip go" onClick={() => go(x.to)}>{x.label}<ArrowRight size={14} /></button>)}</span> : null
/** The state of the local AI, always in the same place. */
export function AiPill() {
  const { me, go, can } = useShell(), jobs = useSyncExternalStore(activity.watch, activity.get), ready = useReady(), dev = onDevice(), ai = me.ai, j = jobs.at(-1)
  const words = j ? (j.stage === 'generating' && j.words ? `${j.words} words` : 'AI working') : ready ? (ai.demo && !dev ? 'Demo AI' : 'AI connected') : 'AI not connected'
  return <Menu label={`Local AI: ${words}`} tip="aistate" className={`aipill ${j ? 'busy' : ready ? 'on' : ''}`} width={318} button={<><Sparkles size={15} /><span>{words}</span></>}><div className="aimenu"><p><Ring state={ready ? 'good' : ''} /><b>{ready ? (dev ? 'A model on this computer' : ai.label) : 'No AI answers now'}</b></p>
    <p className="soft">{j ? `${TASK[j.task]}, on ${j.machine}.` : ready && ai.demo && !dev ? 'Every AI button works here with prepared demo answers. No model runs. In your own office, a model on your own computer does this.' : ready ? `Runs on ${dev ? 'this computer' : ai.machine === 'The EduCRM server' ? 'the EduCRM server' : ai.machine}. Nothing goes to an outside AI service.` : `${ai.needs ?? 'The AI computer does not answer.'} Lists, reminders and approved answers use fixed rules and still work.`}</p>
    {ai.test && !dev && <p className="soft">Last test {ai.test.ok ? 'passed' : 'failed'} {ago(ai.test.at)}, in {(ai.test.ms / 1000).toFixed(1)} seconds.</p>}</div>
    <button onClick={() => go('copilot')}><Sparkles size={17} />Open the copilot</button>{(can('ai') || ai.device) && <button onClick={() => go('ai')}><Cpu size={17} />{can('ai') ? 'AI setup' : 'Use a model on this computer'}</button>}</Menu>
}
