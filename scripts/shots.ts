/** Walks the app in a real browser as each person would. Usage: tsx scripts/shots.ts <address> <folder> [counsellor|numbers|manager|phone|chat]. Without a part, all run together. */
import { chromium, type Page } from 'playwright'
import { mkdirSync } from 'node:fs'
const base = process.argv[2] ?? 'http://localhost:8787', out = process.argv[3] ?? 'shots', only = process.argv[4]
mkdirSync(out, { recursive: true })
const b = await chromium.launch({ channel: 'chrome' }), errs: string[] = []
const at = (p: Page, h: string) => p.evaluate((x) => { location.hash = x }, h)
const person = async (p: Page, name: string) => { await p.locator('.rows .row').filter({ hasText: name }).first().click(); await p.getByRole('heading', { name }).waitFor(); await p.locator('.dock').waitFor() }
const parts: Record<string, { size: [number, number]; run: (p: Page, snap: (n: string) => Promise<void>) => Promise<void> }> = {
  counsellor: { size: [1440, 900], run: async (p, snap) => {
    await snap('02-day'); await person(p, 'Riya Sharma'); await snap('03-student')
    await p.getByRole('button', { name: 'Call', exact: true }).click(); await p.getByRole('button', { name: 'End call' }).click(); await p.getByRole('button', { name: 'We talked' }).click(); await p.getByRole('button', { name: 'Approve and save' }).waitFor(); await snap('04-call-to-record')
    await p.getByRole('button', { name: 'Approve and save' }).click(); await p.locator('.toasts').getByText(/Saved/).waitFor()
    await p.getByRole('tab', { name: 'Ask' }).click(); await p.locator('.chip').first().click(); await p.locator('.it').first().waitFor(); await snap('05-ask')
    await at(p, 'students'); await p.locator('.col li').first().waitFor(); await snap('06-students')
  } },
  /** Every number on the first page of each role must open exactly as many students as it says. */
  numbers: { size: [1440, 900], run: async (p, snap) => {
    let all = 0; for (const [role, home] of [['Counsellor', 'day'], ['Team Lead', 'today'], ['Manager', 'today']] as const) {
      if (role !== 'Counsellor') { const old = await p.locator('.rail').innerText(); await p.getByRole('radio', { name: role }).click(); await p.waitForFunction((x) => (document.querySelector('.rail') as HTMLElement)?.innerText !== x, old, { timeout: 15_000 }) } await p.locator('.alerts button').first().waitFor(); await p.waitForTimeout(1500); if (role === 'Team Lead') await snap('18-team-lead')
      const n = await p.locator('.alerts button').count(); for (let i = 0; i < n; i++) {
        const card = p.locator('.alerts button').nth(i), want = Number(await card.locator('b').innerText()), name = await card.locator('span').first().innerText(); await card.click(); await p.locator('.rows > li').first().waitFor(); await p.waitForTimeout(500)
        const said = (await p.locator('.view').innerText()).match(/of (\d+)/)?.[1], got = said ? Number(said) : await p.locator('.rows > li').count(); all++; if (got !== want) errs.push(`numbers: ${role}, ${name}: the card says ${want}, the list has ${got}`)
        await at(p, home); await p.locator('.alerts button').first().waitFor(); await p.waitForTimeout(400)
      } }
    console.log(`numbers: ${all} cards compared with their lists`)
  } },
  manager: { size: [1440, 900], run: async (p, snap) => {
    await p.getByRole('radio', { name: 'Manager' }).click(); await p.getByText('What needs attention').first().waitFor(); await snap('08-manager')
    for (const [h, sel, n] of [['automations', '.rule', '09-automations'], ['answers', '.gridcards li', '10-answers'], ['channels', '.grid .card', '11-channels'], ['ai', '.card', '12-ai-setup'], ['security', 'table', '13-security']]) { await at(p, h); await p.locator(sel).first().waitFor(); await snap(n) }
    await at(p, 'break-in'); await p.getByRole('button', { name: /Run all/ }).click(); await p.getByText(/of \d+ attempts were stopped by/).waitFor({ timeout: 25_000 }); await snap('07-break-in')
    await at(p, 'security'); await p.getByRole('button', { name: 'Check for tampering' }).click(); await p.getByText(/entries match their seals/).first().waitFor()
  } },
  phone: { size: [390, 844], run: async (p, snap) => {
    await snap('14-phone-day'); await person(p, 'Riya Sharma'); await snap('15-phone-student'); await p.getByRole('radio', { name: 'Manager' }).click(); await p.getByText('What needs attention').first().waitFor(); await snap('16-phone-manager')
    for (const h of ['', 'students', 'answers', 'automations', 'channels', 'ai', 'security', 'break-in']) { await at(p, h); await p.waitForTimeout(600); const w = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (w > 0) errs.push(`phone: #${h} is ${w}px too wide`) }
  } },
  chat: { size: [1440, 900], run: async (p, snap) => {
    const key = await p.evaluate(async () => (await fetch('/api/health')).ok) // The page is up before the second window opens.
    if (!key) throw new Error('health'); await p.getByRole('radio', { name: 'Manager' }).click(); await p.getByText('What needs attention').first().waitFor(); await at(p, 'channels')
    const [s] = await Promise.all([p.context().waitForEvent('page'), p.getByRole('link', { name: 'Open the student page' }).click()]); s.setDefaultTimeout(12_000)
    await s.getByLabel(/name/i).first().fill('Leela Nair'); await s.getByLabel(/mobile|phone/i).first().fill('5550098765'); await s.getByRole('textbox').last().fill('Can I visit the campus on Saturday?'); await s.getByRole('button', { name: /send|start/i }).first().click()
    await s.getByText('Can I visit the campus on Saturday?').first().waitFor(); const sent = Date.now(); await at(p, 'students'); await p.getByPlaceholder(/Name or programme/).fill('Leela'); await p.getByText('Leela Nair').first().waitFor({ timeout: 20_000 }); console.log(`chat: a new enquiry was on the manager's list ${Date.now() - sent} ms after sending`); await p.getByText('Leela Nair').first().click(); await p.locator('.dock').waitFor()
    await p.locator('.dock textarea').fill('Yes, Saturday works. Please come at 11 am.'); await p.locator('.dock').getByRole('button', { name: /^Send/ }).click(); await s.getByText('Saturday works').waitFor({ timeout: 20_000 }); await s.screenshot({ path: `${out}/17-chat.png` })
  } },
}
await Promise.all(Object.entries(parts).filter(([k]) => !only || k === only).map(async ([k, { size, run }]) => {
  const c = await b.newContext({ viewport: { width: size[0], height: size[1] } }), p = await c.newPage(), t = Date.now()
  p.setDefaultTimeout(8_000); await c.addInitScript(() => { for (const r of ['counsellor', 'lead', 'manager']) localStorage.setItem(`educrm-tour-${r}`, '1') })
  p.on('pageerror', (e) => errs.push(`${k}: ${e.message}`)); p.on('console', (m) => { if (m.type() === 'error' && !/status of 4/.test(m.text())) errs.push(`${k}: ${m.text()}`) })
  try {
    await p.goto(base); const open = p.getByRole('button', { name: 'Open the practice office' }); await open.waitFor(); if (k === 'counsellor') await p.screenshot({ path: `${out}/01-welcome.png` })
    const s = Date.now(); await open.click(); await p.getByRole('radio', { name: 'Counsellor' }).click({ timeout: 25_000 }); await p.locator('.rows .row').first().waitFor({ timeout: 25_000 }); console.log(`${k}: demo opened in ${Date.now() - s} ms`)
    await run(p, async (n) => { await p.waitForTimeout(700); await p.screenshot({ path: `${out}/${n}.png` }) }); console.log(`${k}: passed in ${((Date.now() - t) / 1000).toFixed(1)} s`)
  } catch (e) { errs.push(`${k}: ${(e as Error).message.split('\n').slice(0, 4).join(' ')}`); await p.screenshot({ path: `${out}/fail-${k}.png` }) }
}))
await b.close(); if (errs.length) { console.log(errs.join('\n')); process.exitCode = 1 }
