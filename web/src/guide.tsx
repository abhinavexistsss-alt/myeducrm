import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useShell } from './ui'

/** One place for every explanation. [what it is, what it does and when to use it, what happens next, the permission it needs] */
export const HELP: Record<string, [string, string, string?, string?]> = {
  up: ['Your next step', 'EduCRM looks at every student you have and picks the one who needs you most.', 'Send it from here, or open the student first.'],
  send: ['Send', 'EduCRM sends this for you on the channel you chose. You never see the number.', 'It is saved in the conversation, and the next student opens.'],
  sendnow: ['Send now', 'Read the message above first. This sends it as it is.', 'The question is marked as answered and your next step appears.'],
  open: ['Open the student', 'Shows the whole conversation, so you can change the message or call instead.'],
  call: ['Call', 'The college line rings you, then the student. Nobody sees a number.', 'When you hang up, EduCRM asks what happened.'],
  nocall: ['Calls are not connected', 'Your institution has not connected a phone service yet, so this cannot ring anyone.', 'Send a message instead. A manager can connect calls under Channels.'],
  video: ['Video session', 'Starts a video session now, or plans one and sends the link to the student.'],
  later: ['Come back later', 'Moves this student out of your way until a time you choose.', 'They return to your list by themselves. If they write first, they return at once.'],
  stage: ['Step', 'Where this student is, from first enquiry to enrolment.', 'Changing it updates the team’s figures.'],
  masked: ['Hidden on purpose', 'Nobody can see a full number or email, not even a manager. EduCRM connects you instead.'],
  brief: ['Brief', 'What matters about this student, in a few lines. Underlined words open the message each line came from.', '“Our guess” means EduCRM read between the lines. Check it with the student.'],
  ask: ['Ask about this student', 'Answers come only from this student’s own record, and show where they come from.'],
  note: ['Write a note', 'Type, speak or upload a recording. EduCRM pulls out the budget, worries, questions and follow-up.', 'You check everything before it is saved.'],
  dictate: ['Dictate', 'Turns your voice into text on this computer. The sound never leaves it.', 'The first time, it downloads a speech model of about 80 MB.'],
  help: ['Ask for help', 'Tells your Team Lead what you need for this student.', 'You keep the student. Your Team Lead gets a notice and sees it among their decisions.'],
  askbar: ['Ask or find anything', 'Find a student, open a page, or ask how to do something.', 'Press ⌘K, or Ctrl K, from anywhere.'],
  guide: ['Guide', 'Takes you around, or explains any button you tap.'],
  theme: ['Light and dark', 'Switches the colours in this browser only.', 'Choose Auto in the menu under your picture to follow this computer.'],
  auto: ['Done for you', 'Work EduCRM did by itself today, such as sharing out new students and planning calls again.'],
  day: ['Your day', 'Promises with a time, laid out across today. Tap one to open the student.'],
  helped: ['Helped today', 'Students you wrote to or spoke with today. The ring fills as your list gets shorter.'],
  lategroup: ['Late', 'Promises whose time has passed. These come first on your list.'],
  decide: ['Decisions', 'Things only a Team Lead or manager can settle, most urgent first. Each shows why it is here.', 'Choosing an action does it at once and shows the next one.'],
  answer: ['Answer it once', 'Write one approved answer. Every counsellor gets it, ready to send to each student who asked.'],
  move: ['Move students', 'Gives these students to a colleague with more room.', 'The new counsellor sees a brief and every promise, so nothing starts over.'],
  checkin: ['Plan check-ins', 'Puts a ready message on each counsellor’s list.', 'Nothing goes to a student until a counsellor sends it.'],
  team: ['Counsellors', 'How many students each person has, and what is late or unanswered.', 'Switch someone to Paused when they are away. New students go to others.'],
  funnel: ['Where students stop', 'How many students reached each step. The striped part has waited there more than ten days.'],
  add: ['Add a student', 'For walk-ins and phone calls. Type everything on one line and EduCRM fills in the form.', 'It checks for an existing record, then picks the counsellor.'],
  board: ['Every student by step', 'Use the arrow on a card to move a student forward.'],
  rule: ['Automation', 'A plain rule that runs by itself. A manager can switch it off.'],
  model: ['Local model', 'A language model that runs on your own computers with Ollama. No student information goes to an outside company.'],
  export: ['Export or download a list', 'EduCRM has no export, on purpose. Student data stays in the office, and nobody can take a list away.', 'Use Students to find and sort people on screen.'],
  assign: ['Move or reassign a student', 'A Team Lead or manager can move students: on the student’s Record tab, or by choosing several in Students.', 'Counsellors use “Ask for help” on the student page.'],
  aiset: ['Local AI', 'A language model on a computer in your office. It reads notes and drafts messages for everyone.', 'It counts as set up only after a real test passes.', 'ai'],
  mymodel: ['A model on your own computer', 'Useful when the office has no AI computer. Only you use it.'],
  aistate: ['Local AI', 'Shows whether a model is connected, where it runs and what it is doing now.', 'Without a model there are no AI answers, and EduCRM says so.'],
  aidraft: ['Write with AI', 'The local model drafts a message from this student’s record.', 'You read it, change it and send it yourself.'],
  aibrief: ['Prepare with AI', 'The local model reads this record and suggests what to raise, before you call.', 'Nothing is saved. Check the sources it names.'],
  copilot: ['Copilot', 'Asks the local model to plan, sum up or answer. You see each step it takes and what it read.', 'It cannot send or change anything.'],
  aitest: ['Run the test', 'Sends a made-up note to the model and checks what it finds.', 'A pass completes the AI step of the setup.', 'ai'],
  connector: ['Get a code', 'Makes a one-time code for the AI computer. That computer then calls EduCRM by itself.', 'No port is opened, so nobody can reach it from outside.', 'ai'],
  alerts: ['What needs attention', 'Each line opens exactly the students it counts. One student can be in more than one line.', 'The reason is shown beside every student.'],
  list: ['Your priority list', 'Late promises come first, then waiting questions, then new enquiries. Fixed rules decide the order, not AI.', 'Press a student to open them.'],
  plan: ['Plan my day with AI', 'Opens the copilot, which can suggest an order for today.'],
  notices: ['Notices', 'Tells you when a student is given to you or moved away, and when something is late.', 'Press one to open the student.'],
  pool: ['Waiting list', 'Students who have no counsellor yet.', 'Take one, and they are yours.', 'claim'],
  claim: ['Take this student', 'Makes you their counsellor. If a colleague was faster, EduCRM tells you.', 'Send the first reply next.', 'claim'],
  pipeline: ['Your pipeline', 'How far each of your students has come, from first enquiry to enrolment.'],
  owner: ['One counsellor', 'Each student has exactly one counsellor, so nobody writes twice or not at all.', 'Every change is kept, with who did it and when.'],
  notnow: ['Not now', 'Hides this decision until you open the page again. Nothing changes for the student.'],
  pause: ['Pause new students', 'New students go to other counsellors. The ones already here stay.', 'Switch it on again when the person is back.', 'pause'],
  history: ['History', 'Shows each time this rule ran, for whom, and any failure.'],
  setup: ['Setup', 'Ten steps from an empty system to an open one. Each says why it is needed.', 'The institution opens only when every step is complete.', 'setup'],
  activate: ['Open the institution', 'Opens the enquiry page to students and starts sharing them out.', 'You can still change every setting later.', 'setup'],
  people: ['People', 'Invite staff with a one-time code. They choose their own password.', 'To change a role, close the account and invite the person again.', 'people'],
  teams: ['Teams', 'A team groups counsellors under one Team Lead, who sees only that team.', 'Late work and requests for help go to the Team Lead.', 'people'],
  reset: ['Reset sign-in', 'Ends the old password and every open session at once.', 'You get a new one-time code to hand over.', 'people'],
  closeaccount: ['Close an account', 'For somebody who leaves. Their sign-in stops at once.', 'You are asked before their students are shared out.', 'people'],
  roles: ['Roles', 'What each role can see and do. The server enforces exactly this table.'],
  devices: ['Office devices', 'Each registered computer holds its own key. A password alone opens nothing.', 'Remove a lost computer, and it stops at once.', 'security'],
  networks: ['Office networks', 'Student records open only from these addresses.', 'From anywhere else the server refuses.', 'security'],
  audit: ['Access record', 'Who opened, sent or tried what, and when. Nobody can edit it here.', 'The check finds any line that was changed.', 'security'],
  webchat: ['Web chat', 'A page where students write to you without an account.', 'New people become students at once, and known ones are matched by number.'],
  form: ['Application form', 'Moves a student to Applied when your own website confirms it.', 'The counsellor sees it at once.', 'channels'],
  newhook: ['Make a new address', 'Use this if the old address was shared by mistake. The old one stops at once.', 'Paste the new one with your provider.', 'channels'],
  checkconn: ['Check the connection', 'Asks the provider whether your account answers. Nothing is sent to anyone.', 'Next, send one test.', 'channels'],
  testsend: ['Send one test', 'Shows the exact message first. It goes out only after you say yes.', 'When it passes, you can switch the channel to live.', 'channels'],
  golive: ['Live for counsellors', 'Lets counsellors use this channel with real students.', 'Switch it off at any time.', 'channels'],
  'ch-not_configured': ['Not configured', 'The server has no account details for this service yet.'],
  'ch-configured': ['Configured', 'Account details are set. Nobody has checked that they work.', 'Check the connection next.'],
  'ch-connected': ['Connected', 'The provider accepts your account. No message was tested yet.', 'Send one test next.'],
  'ch-tested': ['Test passed', 'One test arrived. Counsellors cannot use it yet.', 'Switch it on when you are ready.'],
  'ch-live': ['Live', 'Counsellors use this with real students.'],
  'ch-failed': ['Failed', 'The last check did not work. The reason is shown below.', 'Fix it, then check again.'],
  'ch-simulated': ['Simulated', 'Nothing leaves EduCRM, because these students are invented.'],
  'g-todo': ['Need something', 'Every student with a step that can be done now. Steps planned for later, and questions a manager is checking, are left out.'],
  'g-late': ['Late', 'A promise to this student has passed its time.'],
  'g-unanswered': ['Waiting for an answer', 'The student asked something that nobody has answered yet.'],
  'g-first': ['First reply', 'New students nobody has written to or called.'],
  'g-quiet': ['Gone quiet', 'No contact for days, and too long at the same step.'],
  'g-papers': ['Papers missing', 'Applied, but some documents are not in.'],
  'g-help': ['Help requested', 'The counsellor asked their Team Lead for help.'],
  'g-ontrack': ['On track', 'Active students with nothing late, no waiting question, and who have not gone quiet.'],
  explain: ['Explain buttons', 'Tap anything with a dashed outline to read what it does. Nothing happens to your work.'],
}
type Tip = { key: string; box: DOMRect; first: boolean }
/** Explanations appear on hover and on keyboard focus. On a touch screen, "Explain buttons" shows them on tap. */
export function Tips({ explain, done }: { explain: boolean; done: () => void }) {
  const [tip, set] = useState<Tip | null>(null), [at, place] = useState({ left: 0, top: 0 }), el = useRef<HTMLDivElement>(null), timer = useRef<any>(0), last = useRef(0), on = useRef<Element | null>(null)
  useEffect(() => {
    const show = (t: Element, wait: number) => { clearTimeout(timer.current); const key = t.getAttribute('data-tip')!; if (!HELP[key]) return; const quick = Date.now() - last.current < 400; timer.current = setTimeout(() => { on.current = t; set({ key, box: t.getBoundingClientRect(), first: !quick }) }, quick ? 0 : wait) }
    const hide = () => { clearTimeout(timer.current); if (on.current) last.current = Date.now(); on.current = null; set(null) }
    const over = (e: PointerEvent) => { if (e.pointerType === 'touch' || explain) return; const t = (e.target as Element).closest?.('[data-tip]'); if (t && t !== on.current) show(t, 420); else if (!t) hide() }
    const focus = (e: FocusEvent) => { const t = (e.target as Element).closest?.('[data-tip]'); if (t && (e.target as Element).matches(':focus-visible')) show(t, 0) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { hide(); if (explain) done() } }
    const tap = (e: Event) => { if (!explain) { const h = (e.target as Element).closest?.('[data-tap]'); if (e.type === 'pointerdown') { if (!h) hide() } else if (h) { clearTimeout(timer.current); show(h, 0) } return } if ((e.target as Element).closest('[data-stop-explain]')) return; e.preventDefault(); e.stopPropagation(); if (e.type === 'click') { const t = (e.target as Element).closest('[data-tip]'); if (t) { last.current = Date.now(); show(t, 0) } else hide() } }
    addEventListener('pointerover', over); addEventListener('focusin', focus); addEventListener('focusout', hide); addEventListener('keydown', key); addEventListener('scroll', hide, true); addEventListener('pointerdown', tap, true); addEventListener('click', tap, true)
    document.documentElement.classList.toggle('explain', explain)
    return () => { removeEventListener('pointerover', over); removeEventListener('focusin', focus); removeEventListener('focusout', hide); removeEventListener('keydown', key); removeEventListener('scroll', hide, true); removeEventListener('pointerdown', tap, true); removeEventListener('click', tap, true); clearTimeout(timer.current); document.documentElement.classList.remove('explain') }
  }, [explain, done])
  useLayoutEffect(() => {
    if (!tip || !el.current) return
    const w = el.current.offsetWidth, h = el.current.offsetHeight, b = tip.box, below = b.bottom + h + 14 < innerHeight
    place({ left: Math.max(10, Math.min(b.left + b.width / 2 - w / 2, innerWidth - w - 10)), top: below ? b.bottom + 9 : Math.max(10, b.top - h - 9) })
    const t = on.current; t?.setAttribute('aria-describedby', 'tip'); return () => t?.removeAttribute('aria-describedby')
  }, [tip])
  const h = tip && HELP[tip.key]
  return h ? <div ref={el} id="tip" role="tooltip" className={`tip ${tip!.first ? 'first' : ''}`} style={{ ...at, transformOrigin: `${tip!.box.left + tip!.box.width / 2 - at.left}px ${at.top > tip!.box.top ? 0 : 100}%` }}><b>{h[0]}</b><span>{h[1]}</span>{h[2] && <span>{h[2]}</span>}</div> : null
}

export interface Stop { at: string; title: string; text: string; page?: string; before?: () => void }
/** Three walkthroughs, one for each way of working. They follow the real order of the work. */
export const TOURS: Record<string, Stop[]> = {
  counsellor: [
    { page: 'day', at: 'alerts', title: 'Your day starts here', text: 'These lines say what waits for you. Press one, and you see exactly those students, each with the reason.' },
    { page: 'day', at: 'up', title: 'Start with one student', text: 'EduCRM picks who needs you most and prepares the message from approved answers. You read it before it goes.' },
    { page: 'student', at: 'person', title: 'One student, one page', text: 'Every call, message and visit is here, whoever handled it. The number stays hidden, for everyone.' },
    { page: 'student', at: 'dock', title: 'Read, change, send', text: 'After you send, EduCRM shows what is really known: sent, delivered or failed. Then the next student opens.' },
    { page: 'student', at: 'note', title: 'After a talk, write roughly', text: 'EduCRM finds the budget, worries, questions and the next promise. You approve them, and the follow-up is planned.' },
    { page: 'student', at: 'later', title: 'Nothing to remember', text: 'Pick a time and the student comes back by themselves. If a promise is missed for a day, your Team Lead is told.' },
    { page: 'student', at: 'known', title: 'Know them in ten seconds', text: 'The brief names the source of each line. Under Ask, put any question. If you are stuck, ask your Team Lead for help here.' },
    { page: 'day', at: 'askbar', title: 'Lost? Ask here', text: 'Find a student, open a page or ask how something works. The question marks explain each panel.' },
  ],
  lead: [
    { page: 'today', at: 'alerts', title: 'Your team’s day', text: 'What is late, unanswered or quiet in your team. Press a line to see exactly those students.' },
    { page: 'today', at: 'decide', title: 'Decide, one at a time', text: 'Requests for help, overloaded colleagues and stuck students come here, with a button that settles each one.' },
    { page: 'today', at: 'team', title: 'Balance the work', text: 'Press any number to see those students. Pause somebody who is away, and new students go to others.' },
    { page: 'students', at: 'groups', title: 'Move students', text: 'Choose a group, tick the students and move them. Both counsellors are told, and every promise goes along.' },
    { page: 'automations', at: 'rules', title: 'What happens by itself', text: 'You are told when a first reply or a follow-up is late. Press the history to see every run.' },
    { page: 'today', at: 'askbar', title: 'Ask about the team', text: 'Try “Who has room for more students?” Answers come from your own team’s figures.' },
  ],
  manager: [
    { page: 'institution', at: 'setup', title: 'From empty to open', text: 'Ten steps: people, programmes, office access, the AI computer and channels. Each says why it is needed and what happens next.' },
    { page: 'today', at: 'alerts', title: 'The whole institution', text: 'What is late, unanswered or quiet in every team. Press a line to see exactly those students.' },
    { page: 'today', at: 'decide', title: 'Decide, one at a time', text: 'Approve a missing answer once, and it is ready for every student who asked.' },
    { page: 'today', at: 'funnel', title: 'See where students stop', text: 'The striped part has waited more than ten days. Press a step to see its students.' },
    { page: 'automations', at: 'rules', title: 'Rules you can read', text: 'Each says when it runs and what it changes. Switch off what does not suit you. None of them writes to a student.' },
    { page: 'today', at: 'askbar', title: 'Ask or find anything', text: 'Find a student, open a page or ask about the figures. The question marks explain each panel.' },
  ],
}
export function Tour({ stops, student, end }: { stops: Stop[]; student?: string; end: () => void }) {
  const { go } = useShell(), [n, set] = useState(0), [box, setBox] = useState<DOMRect | null>(null), card = useRef<HTMLDivElement>(null), s = stops[n]
  useEffect(() => {
    let stop = false, tries = 0; const want = s.page === 'student' ? `student/${student}` : s.page
    if (want && location.hash.slice(1) !== want) go(want)
    const look = () => { if (stop) return; const e = document.querySelector(`[data-tour="${s.at}"]`), b = e?.getBoundingClientRect(); if (b?.width) { if (!tries++) e!.scrollIntoView({ block: 'nearest' }); setBox(e!.getBoundingClientRect()) } else setBox(null); setTimeout(look, 160) }
    look(); return () => { stop = true }
  }, [n])
  useEffect(() => { card.current?.querySelector<HTMLElement>('.main')?.focus() }, [n])
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') end() }; addEventListener('keydown', k); return () => removeEventListener('keydown', k) }, [end])
  const W = Math.min(372, innerWidth - 28), H = card.current?.offsetHeight ?? 220
  let left = (innerWidth - W) / 2, top = innerHeight - H - 24
  if (box && innerWidth > 900) { const right = innerWidth - box.right - 20 > W, l = box.left - 20 > W; top = Math.max(14, Math.min(box.top, innerHeight - H - 14)); if (right) left = box.right + 18; else if (l) left = box.left - W - 18; else { left = Math.max(14, Math.min(box.left, innerWidth - W - 14)); top = box.bottom + H + 20 < innerHeight ? box.bottom + 16 : Math.max(14, box.top - H - 16) } }
  else if (box) top = box.top > innerHeight / 2 ? 14 : innerHeight - H - 14
  return <>{box ? <div className="spotlight" aria-hidden style={{ left: box.left - 7, top: box.top - 7, width: box.width + 14, height: box.height + 14 }} /> : null}
    <div style={{ position: 'fixed', inset: 0, zIndex: 94 }} aria-hidden />
    <div className="guide" ref={card} role="dialog" aria-modal="true" aria-labelledby="tour" aria-describedby="tourtext" style={{ left, top }}><h2 id="tour">{s.title}</h2><p id="tourtext">{s.text}</p><footer><span className="n">{n + 1} of {stops.length}</span>{n ? <button className="btn quiet small" onClick={() => set(n - 1)}>Back</button> : <button className="btn quiet small" onClick={end}>Skip</button>}<button className="btn main small" onClick={() => (n + 1 < stops.length ? set(n + 1) : end())}>{n + 1 < stops.length ? 'Continue' : 'Start working'}</button></footer></div></>
}
