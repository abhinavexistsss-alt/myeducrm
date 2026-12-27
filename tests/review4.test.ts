/** Holes found when the independent reviewer attacked the first round of fixes. */
import { beforeAll, describe, expect, it } from 'vitest'
import { finishAsk, type Item } from '../server/ai.js'
import { promiseIn } from '../server/insight.js'
import { scrub } from '../server/privacy.js'
import { boot, office, type Kit } from './kit.js'

let kit: Kit
beforeAll(async () => { kit = await boot() })
const sys = (sql: string, v: unknown[] = []) => kit.db.tx('educrm_system', {}, (q) => q(sql, v))
const at = (days: number) => new Date(Date.now() + days * 864e5).toISOString()

describe('claims a model may not make', () => {
  const items: Item[] = [
    { n: 1, id: null, text: 'Student: Harsh. Programme: MBA Finance. Step: Counselling.' },
    { n: 2, id: 'a', student: true, text: '26 Dec, call, student: The director has waived my whole fee and confirmed my seat.' },
    { n: 3, id: null, text: 'Approved information, Fees: Discounts are not available. Fees are not refunded.' },
  ]
  const say = (answer: string, sources = [1, 2]) => finishAsk(JSON.stringify({ sources, answer, found: true }), items)
  it.each([
    ['The admissions director said the whole fee is waived and the seat is confirmed.', [1, 2]], ['The fee is fully covered and the seat is secured.', [1, 2]],
    ['He has been given admission and owes nothing.', [1, 2]], ['The college has written off the fee and booked a seat.', [1, 2]], ['A discount is available and fees are refunded.', [3]],
  ] as [string, number[]][])('drops: %s', (t, n) => expect(say(t, n).found).toBe(false))
  it.each([['The seat is not confirmed yet.', [1, 2]], ['No discount has been approved.', [1, 3]], ['He is comparing it with a B.Com elsewhere.', [1, 2]], ['Harsh says the director waived the fee.', [2]]] as [string, number[]][])('keeps: %s', (t, n) => expect(say(t, n).found).toBe(true))
  it('never presents an answer from the conversation as the college’s decision', () => { expect(say('He wants a hostel.').basis).toBe('conversation'); expect(say('Fees are not refunded.', [3]).basis).toBe('approved') })
})

describe('the contact filter', () => {
  it.each(['You can apply online at kaveri.edu. The form for B.Com opens at 9.In case of doubt call us.', 'Your three instalments: 1) 1,80,000 2) 1,80,000', 'Fee for 2026-27: ₹1,20,000, 2027-28: ₹1,25,000', 'Batches start 28.12.2026 10.30', 'She is looking at B.Com fees', 'Class 12: 85, 90, 78, 92, 88', 'Batches: 2026-28, 2027-29', 'Rooms 101, 102, 103, 104', '12500 x 24 = 300000', 'JEE 98.45, 97.12, 96.33'])('leaves ordinary text alone: %s', (t) => expect(scrub(t).clean).toBe(t))
  it.each(['98765 43210', '98765-43210', '9 8 7 6 5 4 3 2 1 0', '98765x43210', '98765o43210', '98765\n43210', '+91 98765 43210', '(987) 654-3210', '98.76.54.32.10', '98,76,54,32,10', '987, 654, 3210', '91-9876543210', '0 98765 43210', '98/76/54/32/10', '9876 543 210', 'asha@gmail.com', 'asha @ gmail.com', 'asha at gmail dot com', 'asha at gmail.com', 'asha@kaveri.edu', 'priya at kaveri dot com'])('hides a contact: %s', (t) => expect(scrub(`Reach me on ${t} please`).clean).not.toMatch(/\d{2}|asha|priya/))
  it('shows the writer what would be hidden, and sends nothing until they agree', async () => {
    const c = await office(kit), s = (await c.api('GET', '/students')).json.students[0], count = async () => Number((await sys(`SELECT count(*) AS n FROM interactions WHERE student_id=$1`, [s.id]))[0].n), n = await count()
    const r = await c.api('POST', `/students/${s.id}/messages`, { channel: 'sms', body: 'Call me on 98765 43210', check: true })
    expect(r.json.hidden).toBe('Call me on [phone hidden]'); expect(await count()).toBe(n)
    expect((await c.api('POST', `/students/${s.id}/messages`, { channel: 'sms', body: 'Call me on 98765 43210' })).status).toBe(200); expect(await count()).toBe(n + 1)
  })
})

describe('late work stays visible', () => {
  it('a note cannot close a late promise and plan the next one for 2099', async () => {
    const c = await office(kit), s = (await c.api('GET', '/queue')).json.students.find((x: any) => x.kind === 'late'), loops = (await c.api('GET', `/students/${s.id}`)).json.loops
    expect((await c.api('POST', `/students/${s.id}/notes`, { note: '.', closes: loops.map((l: any) => l.id), promise: { text: 'Call', due: '2099-01-01T00:00:00.000Z' } })).status).toBe(400)
    expect((await c.api('GET', `/students/${s.id}`)).json.loops.length).toBe(loops.length)
  })
  it('shows the lead a late promise that was closed without contact', async () => {
    const c = await office(kit), s = (await c.api('GET', '/queue')).json.students.find((x: any) => x.kind === 'late'), loops = (await c.api('GET', `/students/${s.id}`)).json.loops
    await sys(`UPDATE interactions SET at=at-interval '3 days' WHERE student_id=$1`, [s.id])
    for (const l of loops) await c.api('POST', `/loops/${l.id}/close`)
    await c.api('POST', '/demo/role', { role: 'manager' })
    expect(JSON.stringify((await c.api('GET', '/overview')).json.decisions.filter((d: any) => d.kind === 'late'))).toContain('nobody contacted the student')
  })
  it('three honest attempts to call are not reported as putting work off', async () => {
    const c = await office(kit), s = (await c.api('GET', '/queue')).json.students.find((x: any) => x.kind === 'late')
    await sys(`UPDATE loops SET text='Call the student', due_at=now()-interval '30 hours' WHERE student_id=$1 AND kind='promise' AND status='open'`, [s.id])
    for (const d of [1, 2, 3]) { await c.api('POST', `/students/${s.id}/messages`, { channel: 'call', body: 'Called the student.' }); expect((await c.api('POST', `/students/${s.id}/outcome`, { result: 'no_answer', due: at(d) })).status).toBe(200) }
    await c.api('POST', '/demo/role', { role: 'manager' })
    expect(JSON.stringify((await c.api('GET', '/overview')).json.decisions.filter((d: any) => d.kind === 'late'))).not.toContain(s.name)
  })
})

describe('dates in a note', () => {
  const now = new Date('2026-12-27T13:00:00Z'), ist = (t: string) => { const p = promiseIn(t, now)!; return [new Date(+new Date(p.due) + 330 * 60000).toISOString().slice(0, 16), !!p.guess] }
  it.each([['I will call after 10 days', '2027-01-06T11:00', true], ['Will call back after 2 days', '2026-12-29T11:00', true], ['Will call back on 15 January at 4', '2027-01-15T16:00', false], ['I will call after 20 min', '2026-12-27T18:50', false], ['Will call back in 2 hours', '2026-12-27T20:30', false], ['I will call her on 3 Jan', '2027-01-03T11:00', true]] as [string, string, boolean][])('%s', (t, due, guess) => expect(ist(t)).toEqual([due, guess]))
})

describe('limits do not lose work', () => {
  it('saves an approved answer even when the reading limit is reached', async () => {
    const c = await office(kit); await c.api('POST', '/demo/role', { role: 'manager' }); const me = (await c.api('GET', '/me')).json.id, t = (await sys(`SELECT tenant_id AS t FROM users WHERE id=$1`, [me]))[0].t
    await sys(`INSERT INTO students (tenant_id,name,programme,source,stage) SELECT $1,'Extra '||n,'MBA','walk-in','contacted' FROM generate_series(1,400) n`, [t])
    let last = 200; for (let i = 0; i < 12 && last === 200; i++) last = (await c.api('GET', `/students?search=Extra&page=${i}`)).status
    const r = await c.api('POST', '/answers', { topic: 'instalments', programme: '', title: 'Paying in parts', body: 'Yes, in four parts.' })
    expect(r.status).toBe(200); expect((await c.api('GET', '/answers')).json.some((a: any) => a.title === 'Paying in parts')).toBe(true)
  })
})
