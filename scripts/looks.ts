/** Pictures of every page, in light, dark and on a phone. Usage: tsx scripts/looks.ts <address> <folder> <light|dark|phone|front>. */
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
const [base, out, part] = process.argv.slice(2), phone = part === 'phone', errs: string[] = []; mkdirSync(out, { recursive: true })
const b = await chromium.launch({ channel: 'chrome' }), c = await b.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 } }), p = await c.newPage(); p.setDefaultTimeout(9000)
await c.addInitScript((t) => { for (const r of ['counsellor', 'lead', 'manager']) localStorage.setItem(`educrm-tour-${r}`, '1'); if (!localStorage.getItem('educrm-theme')) localStorage.setItem('educrm-theme', t) }, part === 'dark' ? 'dark' : 'light')
p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/status of 4/.test(m.text())) errs.push(m.text()) })
const snap = async (n: string) => { await p.waitForTimeout(900); await p.screenshot({ path: `${out}/${part}-${n}.png` }); const w = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (w > 0) errs.push(`${n}: ${w}px too wide`) }, at = (h: string) => p.evaluate((x) => { location.hash = x }, h)
await p.goto(base!)
if (part === 'front') { for (const t of ['light', 'dark']) { await p.evaluate((x) => localStorage.setItem('educrm-theme', x), t); for (const [path, n] of [['/', 'welcome'], ['/setup', 'setup'], ['/join', 'join']] as const) { await p.goto(base + path); await p.locator('.panel').waitFor(); await snap(`${n}-${t}`) } } await p.setViewportSize({ width: 390, height: 844 }); await p.goto(base!); await p.locator('.panel').waitFor(); await snap('phone') }
else {
  await p.getByRole('button', { name: 'Open the practice office' }).click(); await p.getByRole('radio', { name: 'Counsellor' }).click({ timeout: 25_000 }); await p.locator('.rows .row').first().waitFor({ timeout: 25_000 }); await snap('day')
  await p.locator('.rows .row').first().click(); await p.locator('.dock').waitFor(); await snap('student'); await at('results'); await snap('results'); await at('students'); await snap('students'); await at('waiting'); await snap('waiting'); await at('copilot'); await snap('copilot')
  await p.getByRole('radio', { name: 'Manager' }).click(); await p.getByText('What needs attention').first().waitFor(); await snap('today')
  for (const h of ['team', 'answers', 'automations', 'channels', 'institution', 'people', 'roles', 'ai', 'security', 'break-in']) { await at(h); await p.locator('.hero').waitFor(); await snap(h) }
  await at('team'); await snap('team')
}
console.log(part, errs.length ? errs.join('\n') : 'no errors'); await b.close()
