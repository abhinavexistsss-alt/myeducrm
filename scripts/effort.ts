/** Counts what a person has to do for everyday jobs: clicks, keys and the time the system takes. Usage: tsx scripts/effort.ts [address] */
import { chromium, type Page } from 'playwright'
const base = process.argv[2] ?? 'http://localhost:8787'
const b = await chromium.launch({ channel: 'chrome' })
const words = (s: string) => s.trim().split(/\s+/).length
let reading = ''
const jobs: [string, string, (p: Page) => Promise<() => Promise<unknown>>, ][] = [
  ['Answer a question that has an approved answer', 'counsellor', async (p) => { return async () => { await p.getByRole('button', { name: /Harsh Vardhan/ }).first().click(); await p.locator('.dock, .up').getByRole('button', { name: /^Send/ }).first().click(); await p.locator('.receipt').waitFor() } }],
  ['Record a finished call: summary, details, next follow-up', 'counsellor', async (p) => { await open(p, 'Riya Sharma'); reading = `Words to read before taking over Riya Sharma. Next step: ${words(await p.locator('.dock .next .t').innerText())}. Brief: ${words(await p.locator('.known .sect').first().innerText())}. Whole conversation: ${words(await p.locator('.thread').innerText())}.`; await p.getByRole('button', { name: 'Call', exact: true }).click(); await p.getByRole('button', { name: 'End call' }).click(); return async () => { await p.getByRole('button', { name: 'We talked' }).click(); await p.getByRole('button', { name: 'Approve and save' }).click(); await p.locator('.toasts').getByText(/Saved/).waitFor() } }],
  ['Record a call from a short typed note', 'counsellor', async (p) => { await open(p, 'Riya Sharma'); return async () => { await p.getByRole('button', { name: 'Write a note' }).click(); await p.getByLabel('Note', { exact: true }).pressSequentially('Father says fee too high. Asked about education loan. Call Tuesday 5'); await p.getByRole('button', { name: 'Fill in the record' }).click(); await p.getByRole('button', { name: 'Approve and save' }).click(); await p.locator('.toasts').getByText(/Saved/).waitFor() } }],
  ['Record a call nobody answered and plan the next try', 'counsellor', async (p) => { await open(p, 'Riya Sharma'); await p.getByRole('button', { name: 'Call', exact: true }).click(); await p.getByRole('button', { name: 'End call' }).click(); return async () => { await p.getByRole('button', { name: 'No answer' }).click(); await p.locator('.toasts').getByText(/Next call planned/).waitFor() } }],
  ['Add a walk-in who asks a question', 'counsellor', async (p) => async () => { await p.getByRole('button', { name: 'Add', exact: true }).click(); await p.getByLabel('Type it all here').pressSequentially('Asha Menon, 55500 12345, MBA Finance, Kochi, can she pay in instalments?'); await p.getByRole('button', { name: 'Add student' }).click(); await p.getByRole('heading', { name: 'Student added' }).waitFor() }],
  ['Plan check-ins for every student stuck at one step', 'manager', async (p) => async () => { for (let n = 0; n < 9 && !(await p.getByText(/students are stuck/).count()); n++) await p.getByRole('button', { name: 'Next', exact: true }).click(); await p.getByRole('button', { name: 'Plan the check-ins' }).click(); await p.locator('.toasts').getByText(/check-in|planned/i).waitFor() }],
  ['Answer a counsellor’s call for help by moving the student', 'manager', async (p) => async () => { for (let n = 0; n < 9 && !(await p.getByText(/needs help with/).count()); n++) await p.getByRole('button', { name: 'Next', exact: true }).click(); await p.getByRole('button', { name: /^Move to/ }).click(); await p.locator('.toasts').getByText(/moved to/i).waitFor() }],
]
async function open(p: Page, name: string) { await p.locator('.rows .row').filter({ hasText: name }).first().click(); await p.locator('.dock').waitFor() }
const out = await Promise.all(jobs.map(async ([name, role, prepare]) => {
  const c = await b.newContext({ viewport: { width: 1440, height: 900 } }), p = await c.newPage(); p.setDefaultTimeout(5_000)
  await p.addInitScript(() => { for (const r of ['counsellor', 'lead', 'manager']) localStorage.setItem(`educrm-tour-${r}`, '1'); const w = window as any; w.did = { clicks: 0, keys: 0 }; addEventListener('click', (e) => { if (e.isTrusted) w.did.clicks++ }, true); addEventListener('keydown', () => w.did.keys++, true) })
  try {
    await p.goto(base); await p.getByRole('button', { name: 'Open the practice office' }).click(); await p.locator('.rows .row').first().waitFor(); await p.waitForTimeout(400)
    if (role === 'manager') { await p.getByRole('radio', { name: 'Manager' }).click(); await p.getByRole('heading', { name: 'Decisions' }).waitFor() }
    const go = await prepare(p); await p.evaluate(() => { (window as any).did = { clicks: 0, keys: 0 } }); const t = Date.now(); await go()
    return { job: name, ...(await p.evaluate(() => (window as any).did)), seconds: +((Date.now() - t) / 1000).toFixed(1) }
  } catch (e) { return { job: name, failed: (e as Error).message.split('\n').slice(0, 4).join(' ') } }
}))
console.table(out); console.log(reading)
await b.close()
