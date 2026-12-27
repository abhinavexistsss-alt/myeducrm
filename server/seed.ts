import { randomBytes, randomUUID } from 'node:crypto'
import type { Q } from './db.js'
import { hmac, seal, sha256, token, hashPassword } from './crypto.js'
import { maskEmail, maskPhone } from './privacy.js'
import { factsIn, questionsIn, topicOf } from './insight.js'
import { docsFor } from './next.js'
import type { Channel } from './gateway.js'

/** Everything here is invented. Indian mobile numbers start with 6 to 9, so numbers starting with 55 belong to nobody. */
const H = 3600_000, D = 24 * H
type Msg = [hoursAgo: number, ch: Channel | 'note', dir: 'in' | 'out' | 'internal', body: string, answered?: boolean]
/** Nobody plans a call for midnight. A future time outside 10 am to 7 pm in India moves to the next morning. */
const officeHours = (t: number, now: number) => { if (t < now) return t; const d = new Date(t + 330 * 60_000), h = d.getUTCHours(); if (h >= 10 && h < 19) return t; return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + (h >= 19 ? 1 : 0), 11) - 330 * 60_000 }
interface S { name: string; city: string; programme: string; stage: string; owner: number; source: string; days: number; msgs: Msg[]; promise?: [string, number]; escalated?: string; lost?: string }

const STAFF = [
  ['Ananya Rao', 'counsellor', 0, 14, ['MBA', 'BBA']], ['Imran Qureshi', 'counsellor', 0, 14, ['MBA']], ['Neha Kulkarni', 'counsellor', 0, 12, ['BBA', 'BCom']],
  ['Dev Malhotra', 'counsellor', 1, 14, ['BTech', 'BCA']], ['Sana Thomas', 'counsellor', 1, 14, ['BTech']],
  ['Vikram Sethi', 'lead', 0, 0, []], ['Pooja Nair', 'lead', 1, 0, []], ['Meera Iyer', 'manager', null, 0, []],
] as const
/** Two more counsellors, for the test office with ten separate accounts. */
const EXTRA = [['Farhan Ali', 'counsellor', 0, 14, ['BBA', 'BCom']], ['Kriti Menon', 'counsellor', 1, 12, ['BTech', 'BCA']]] as const
const ANSWERS: [string, string, string, string][] = [
  ['fees', 'MBA', 'MBA fees for 2027', 'The two-year MBA costs ₹11.8 lakh in total. This covers tuition, library and exam fees. Hostel is separate.'],
  ['fees', 'BTech', 'BTech fees for 2027', 'The four-year BTech costs ₹9.6 lakh in total, billed by semester at ₹1.2 lakh. Hostel is separate.'],
  ['fees', 'BBA', 'BBA fees for 2027', 'The three-year BBA costs ₹5.4 lakh in total. Hostel is separate.'],
  ['scholarship', '', 'Merit scholarships', 'Merit scholarships cover 10% to 40% of tuition and are based on the entrance score. Students apply with the admission form. No separate fee applies.'],
  ['placements', 'MBA', 'MBA placements', 'For the 2026 MBA batch, 91% of students who used the placement office received an offer. The median package was ₹8.4 lakh a year.'],
  ['hostel', '', 'Hostel', 'Separate hostels for women and men are on campus, with a resident warden and round-the-clock security. A shared room with meals costs ₹1.1 lakh a year.'],
  ['eligibility', 'MBA', 'MBA eligibility', 'Applicants need a bachelor’s degree with 50% marks and a CAT, MAT or XAT score. Final-year students can apply.'],
  ['documents', '', 'Documents needed', 'Students upload class 10 and 12 marksheets, degree marksheets if they have them, a photo and an identity proof. Originals are checked on joining day.'],
]
const STORY: S[] = [
  { name: 'Riya Sharma', city: 'Lucknow', programme: 'MBA Finance', stage: 'counselling', owner: 0, source: 'web chat', days: 9, promise: ['Call Riya and her father about paying in parts', -2], msgs: [
    [212, 'webchat', 'in', 'Hi, I am looking at the MBA in Finance for 2027. What is the total fee?', true], [211, 'webchat', 'out', 'Hello Riya. The two-year MBA costs ₹11.8 lakh in total. Hostel is separate.'],
    [188, 'call', 'out', 'Spoke for 9 minutes. Riya works at an audit firm and wants to move into corporate finance.'], [187, 'sms', 'out', 'Riya, thank you for speaking with us today. Your MBA brochure is in your email.'],
    [186, 'email', 'out', 'MBA Finance brochure and the course outline, as promised on our call.'], [140, 'walkin', 'in', 'Visited campus with her father. He is worried the fee is too high and wants to discuss it at home.'],
    [92, 'video', 'out', 'Video session with a second-year finance student. Riya asked about internships and work culture.'],
    [26, 'whatsapp', 'in', 'My budget is around ₹10 lakh. Can we pay the fee in instalments?'], [25, 'whatsapp', 'in', 'Also please call after 6 pm, my father wants to join.'] ] },
  { name: 'Kabir Anand', city: 'Delhi', programme: 'MBA Marketing', stage: 'new', owner: 0, source: 'web form', days: 0, msgs: [[3, 'webchat', 'in', 'I finished BCom this year. What is the CAT cut-off for the MBA?']] },
  { name: 'Zoya Khan', city: 'Bhopal', programme: 'MBA Finance', stage: 'applied', owner: 0, source: 'education fair', days: 21, promise: ['Check that Zoya uploaded her degree marksheet', 5], msgs: [
    [480, 'walkin', 'in', 'Met at the Bhopal education fair. Interested in finance roles.'], [300, 'call', 'out', 'Spoke for 12 minutes. She will apply this month.'], [70, 'email', 'in', 'I have submitted the form. Which documents should I upload first?', true], [66, 'email', 'out', 'Please upload your class 10 and 12 marksheets, then your degree marksheet.'] ] },
  { name: 'Arjun Mehta', city: 'Jaipur', programme: 'BBA', stage: 'contacted', owner: 0, source: 'referral', days: 6, promise: ['Send Arjun the BBA campus visit dates', -20], msgs: [[140, 'whatsapp', 'in', 'My sister studied here. I want to know about BBA.'], [120, 'call', 'out', 'Spoke for 6 minutes. He would like to see the campus with his mother.'], [44, 'sms', 'in', 'When can we visit the campus?']] },
  { name: 'Tanvi Deshpande', city: 'Pune', programme: 'MBA Business Analytics', stage: 'offered', owner: 0, source: 'web form', days: 40, promise: ['Ask Tanvi about her offer decision', 26], msgs: [[900, 'webchat', 'in', 'Is the analytics course taught with Python?', true], [890, 'webchat', 'out', 'Yes. Python is used from the first term.'], [200, 'call', 'out', 'Spoke for 15 minutes about the offer letter.'], [30, 'whatsapp', 'in', 'I got the offer, thank you. Is there an option to pay by EMI?']] },
  { name: 'Harsh Vardhan', city: 'Patna', programme: 'MBA', stage: 'counselling', owner: 0, source: 'newspaper advert', days: 15, escalated: 'Father wants a written fee breakup before he agrees', msgs: [[330, 'call', 'in', 'Asked about MBA fees after seeing the advert.', true], [328, 'call', 'out', 'Explained the fee. Father joined the call.'], [52, 'sms', 'in', 'Father says the fee is too expensive. Can you give any discount?']] },
  { name: 'Nisha Kapoor', city: 'Kanpur', programme: 'BBA', stage: 'contacted', owner: 0, source: 'education fair', days: 12, msgs: [[280, 'whatsapp', 'in', 'My mother is worried about hostel safety. She wants to see the rooms before we decide.', true], [270, 'whatsapp', 'out', 'Hello Nisha, the women’s hostel is on campus, with a resident warden and security day and night.'], [196, 'call', 'out', 'Spoke for 7 minutes. Nisha likes the course. Her mother will decide.']] },
  { name: 'Dhruv Bansal', city: 'Indore', programme: 'MBA', stage: 'applied', owner: 0, source: 'web form', days: 9, msgs: [[210, 'webchat', 'in', 'I want to do an MBA after two years in sales. What is the fee?', true], [208, 'webchat', 'out', 'Hello Dhruv. The two-year MBA costs ₹11.8 lakh in total. Hostel is separate.'], [130, 'email', 'in', 'I have filled in the application form today.'], [128, 'email', 'out', 'Thank you, Dhruv. We have your form. Your documents come next.']] },
  { name: 'Sara Fernandes', city: 'Mumbai', programme: 'MBA Marketing', stage: 'offered', owner: 0, source: 'referral', days: 18, msgs: [[400, 'call', 'out', 'Spoke for 14 minutes. Sara wants a career in brand management.'], [120, 'email', 'out', 'Congratulations, Sara. Your offer letter is attached.'], [112, 'whatsapp', 'in', 'Thank you! I am also comparing with another college. I will think about it.']] },
  { name: 'Vivaan Shetty', city: 'Bengaluru', programme: 'BBA', stage: 'new', owner: 0, source: 'web form', days: 0, msgs: [[1, 'whatsapp', 'in', 'Hello, do you give any scholarship for BBA? I scored 88% in class 12.']] },
]
const FIRST = ['Aditi', 'Rohan', 'Ishita', 'Karan', 'Sneha', 'Manav', 'Farah', 'Nikhil', 'Pallavi', 'Yash', 'Divya', 'Om', 'Ritika', 'Sameer', 'Lavanya', 'Gaurav', 'Meghna', 'Aarav', 'Nandini', 'Faizan', 'Shreya', 'Pranav', 'Kavya', 'Tushar', 'Bhavna', 'Rehan', 'Anjali', 'Varun', 'Simran', 'Abhay', 'Trisha', 'Mohit', 'Leela', 'Ayaan', 'Swati', 'Jatin', 'Hina', 'Rahul']
const LAST = ['Verma', 'Bose', 'Gill', 'Reddy', 'Joshi', 'Das', 'Ansari', 'Pillai', 'Chauhan', 'Saxena', 'Menon']
const CITY = ['Patna', 'Lucknow', 'Ranchi', 'Kanpur', 'Indore', 'Jaipur', 'Kolkata', 'Varanasi', 'Noida', 'Dehradun']
const COURSE = [['MBA Finance', 'MBA'], ['MBA', 'MBA Marketing'], ['BBA', 'BCom'], ['BTech CSE', 'BCA'], ['BTech AI', 'BTech CSE']]
const COURSE_OF = (owner: number) => COURSE[owner < 5 ? owner : owner === 8 ? 2 : 4]
const OPENERS: [Channel, string][] = [
  ['whatsapp', 'Can the fees be paid in instalments?'], ['email', 'I scored 82% in class 12. Am I eligible for this course?'], ['webchat', 'Is the hostel safe for girls? My mother is worried about it.'], ['sms', 'Is an education loan or EMI possible?'],
  ['call', 'Asked which companies visit for placements.'], ['whatsapp', 'What is the last date to apply?'], ['webchat', 'Do you give scholarships for sports?'], ['email', 'Please share the syllabus. Which electives are offered?'], ['whatsapp', 'Papa wants to discuss the fees. Can we pay in parts?'],
]
const STAGES = ['new', 'contacted', 'counselling', 'contacted', 'applied', 'counselling', 'offered', 'enrolled', 'lost', 'applied', 'counselling']

function crowd(owners: number[]): S[] {
  return FIRST.map((f, i) => {
    const owner = owners[i % owners.length], stage = STAGES[i % STAGES.length], [ch, text] = OPENERS[(i * 4) % OPENERS.length], days = stage === 'new' ? (i % 3) : 4 + ((i * 7) % 38)
    const start = Math.max(days * 24 - 2, 2 + (i % 9)), msgs: Msg[] = [[start, ch, 'in', text, stage === 'enrolled' || stage === 'lost' || i % 3 === 1]]
    if (stage !== 'new') msgs.push([start - 5 - (i % 20), 'call', 'out', `Spoke for ${4 + (i % 11)} minutes about ${COURSE_OF(owner)[i % 2]}.`])
    if (stage === 'counselling' && i % 3 !== 1) msgs.push([20 + i, 'whatsapp', 'in', OPENERS[(i * 2) % 9][1]])
    if (stage === 'applied') msgs.push([40 + i, 'email', 'in', 'I have filled in the application form.'])
    return { name: `${f} ${LAST[(i * 3) % LAST.length]}`, city: CITY[(i * 3) % CITY.length], programme: COURSE_OF(owner)[i % 2], stage, owner, source: ['web form', 'web chat', 'education fair', 'referral', 'newspaper advert'][i % 5], days, msgs,
      promise: ['new', 'lost', 'enrolled'].includes(stage) || i % 3 === 1 ? undefined : [`Call ${f} about the next step`, -30 + ((i * 11) % 90)], lost: stage === 'lost' ? ['Chose another college', 'Fees too high'][i % 2] : undefined }
  })
}

/** Moves invented past events into office hours, 10 am to 6 pm India time. */
function office(ms: number, now: number) {
  if (now - ms < 60 * H) return ms
  const ist = new Date(ms + 330 * 60_000), h = ist.getUTCHours()
  return h >= 10 && h < 18 ? ms : ms - (h - (10 + (h % 8))) * H
}
const bulk = (q: Q, table: string, cols: string, rows: object[]) => q(`INSERT INTO ${table} (${cols}) SELECT ${cols} FROM jsonb_populate_recordset(null::${table}, $1::jsonb)`, [JSON.stringify(rows)])

export async function seedTenant(q: Q, o: { sandbox: boolean; name?: string; test?: boolean; passwords?: Record<string, string> }) {
  const now = Date.now(), iso = (ms: number) => new Date(ms).toISOString(), tenant = randomUUID(), intake = token(12)
  const teams = [{ id: randomUUID(), tenant_id: tenant, name: 'Management' }, { id: randomUUID(), tenant_id: tenant, name: 'Technology' }]
  await q(`SELECT set_config('app.quiet','on',true)`) // Invented history must not ring anybody.
  await q(`INSERT INTO tenants (id,name,is_sandbox,intake_key,activated_at,city,programmes,test_mode,allocation_set,channels_set) VALUES ($1,$2,$3,$4,$5,'Bengaluru',$6,$7,true,true)`, [tenant, o.name ?? 'Kaveri Institute', o.sandbox, intake, o.test ? null : new Date(now), ['MBA Finance', 'MBA Marketing', 'MBA Business Analytics', 'BBA', 'BCom', 'BTech CSE', 'BTech AI', 'BCA'], !!o.test])
  await bulk(q, 'teams', 'id,tenant_id,name', teams)
  const users: any[] = []
  for (const [name, role, team, capacity, programmes] of [...STAFF, ...(o.test ? EXTRA : [])]) {
    const email = `${name.split(' ')[0].toLowerCase()}@kaveri.example`
    users.push({ id: randomUUID(), tenant_id: tenant, team_id: team === null ? null : teams[team].id, email, name, role, capacity, programmes, active: true, accepting: true, failed_logins: 0, password_hash: o.passwords ? await hashPassword((o.passwords[email] = token(9))) : null })
  }
  await bulk(q, 'users', 'id,tenant_id,team_id,email,name,role,capacity,programmes,active,accepting,failed_logins,password_hash', users)
  const papers: any[] = [], students: any[] = [], contacts: any[] = [], inter: any[] = [], loops: any[] = [], facts: any[] = []
  ;[...STORY, ...crowd(o.test ? [1, 2, 3, 4, 8, 9] : [1, 2, 3, 4])].forEach((s, n) => {
    const id = randomUUID(), u = users[s.owner], phone = `+9155${String(20_004_210 + n * 7919).slice(-8)}`, email = `${s.name.toLowerCase().replace(' ', '.')}@example.com`
    const sorted = [...s.msgs].sort((a, b) => b[0] - a[0]), last = (d: string) => sorted.filter((m) => m[2] === d).at(-1)
    students.push({ id, tenant_id: tenant, team_id: u.team_id, owner_id: u.id, name: s.name, city: s.city, programme: s.programme, source: s.source, stage: s.stage, profile: {}, stage_since: iso(now - Math.min(s.days * D, (6 + ((n * 5) % 20)) * D)), lost_reason: s.lost ?? null,
      allocation_reason: `${u.name.split(' ')[0]} handles ${s.programme.split(' ')[0]} and had the most room.`, escalated: !!s.escalated, escalation_note: s.escalated ?? null, last_inbound_at: last('in') ? iso(now - last('in')![0] * H) : null, last_outbound_at: last('out') ? iso(now - last('out')![0] * H) : null, created_at: iso(now - Math.max(s.days * D, 3 * H)) })
    if (['applied', 'offered', 'enrolled'].includes(s.stage)) docsFor(s.programme).slice(0, s.stage === 'applied' ? 1 + (n % 3) : 9).forEach((doc) => papers.push({ tenant_id: tenant, student_id: id, doc, marked_by: u.id, at: iso(now - 3 * D) }))
    for (const [kind, v] of [['phone', phone], ['email', email]] as const) contacts.push({ id: randomUUID(), tenant_id: tenant, student_id: id, kind, ciphertext: seal(v, `${tenant}:${id}:${kind}`), blind_index: hmac('index', `${tenant}:${kind}:${v}`), masked: kind === 'phone' ? maskPhone(v) : maskEmail(v) })
    for (const [h, channel, direction, body, answered] of sorted) {
      const iid = randomUUID(), at = iso(office(now - h * H, now))
      inter.push({ id: iid, tenant_id: tenant, student_id: id, channel, direction, body, meta: {}, mode: channel === 'webchat' || channel === 'walkin' ? 'live' : 'simulated', actor_id: direction === 'in' ? null : u.id, at })
      if (direction !== 'in') continue
      const asks = questionsIn(body).length ? questionsIn(body) : /^Asked/.test(body) ? [{ text: body, topic: topicOf(body) }] : []
      for (const a of asks) loops.push({ id: randomUUID(), tenant_id: tenant, student_id: id, kind: 'question', topic: a.topic, text: a.text, source_interaction_id: iid, status: answered ? 'closed' : 'open', opened_at: at, closed_at: answered ? at : null, due_at: null })
      for (const f of factsIn(body)) if (!facts.some((x) => x.student_id === id && x.field === f.field && x.value === f.value)) facts.push({ id: randomUUID(), tenant_id: tenant, student_id: id, ...f, source_interaction_id: iid, created_at: at })
    }
    if (s.promise) loops.push({ id: randomUUID(), tenant_id: tenant, student_id: id, kind: 'promise', topic: 'other', text: s.promise[0], source_interaction_id: null, status: 'open', opened_at: iso(now - 2 * D), closed_at: null, due_at: iso(officeHours(now + s.promise[1] * H, now)) })
  })
  await bulk(q, 'students', 'id,tenant_id,team_id,owner_id,name,city,programme,source,stage,profile,stage_since,lost_reason,allocation_reason,escalated,escalation_note,last_inbound_at,last_outbound_at,created_at', students)
  await bulk(q, 'student_contacts', 'id,tenant_id,student_id,kind,ciphertext,blind_index,masked', contacts)
  await bulk(q, 'interactions', 'id,tenant_id,student_id,channel,direction,body,meta,mode,actor_id,at', inter)
  await bulk(q, 'loops', 'id,tenant_id,student_id,kind,topic,text,source_interaction_id,status,opened_at,closed_at,due_at', loops)
  await bulk(q, 'facts', 'id,tenant_id,student_id,field,value,basis,quote,source_interaction_id,created_at', facts)
  await bulk(q, 'student_docs', 'tenant_id,student_id,doc,marked_by,at', papers)
  await bulk(q, 'answers', 'id,tenant_id,topic,programme,title,body,approved_by,updated_at', ANSWERS.map(([topic, programme, title, body]) => ({ id: randomUUID(), tenant_id: tenant, topic, programme, title, body, approved_by: users[7].id, updated_at: iso(now - 12 * D) })))
  await q(`SELECT set_config('app.quiet','',true)`)
  return { tenant, intake, users }
}
/** Groups of four letters and digits that are easy to read aloud. Letters that look alike are left out. */
export const readable = (groups: number) => Array.from({ length: groups }, () => Array.from(randomBytes(4), (b) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b & 31]).join('')).join('-')
export async function newCode(q: Q, tenant: string, label: string, by: string | null, kind: 'browser' | 'connector' = 'browser') {
  const code = readable(3)
  await q(`INSERT INTO enrolment_codes (tenant_id,code_hash,label,created_by,kind,expires_at) VALUES ($1,$2,$3,$4,$5,now()+interval '15 minutes')`, [tenant, sha256(code), label, by, kind])
  return code
}
