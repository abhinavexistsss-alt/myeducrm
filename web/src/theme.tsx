/** Light, dark, or whatever the computer uses. The choice stays in this browser. */
import { useSyncExternalStore } from 'react'
import { Monitor, Moon, Sun } from 'lucide-react'
export type Theme = 'light' | 'dark' | 'system'
const root = document.documentElement, watch = new Set<() => void>(), dark = matchMedia('(prefers-color-scheme: dark)')
const get = (): Theme => (root.dataset.theme as Theme) ?? 'system'
const paint = () => { document.querySelector('meta[name=theme-color]')?.setAttribute('content', isDark() ? '#050505' : '#e1e3e7'); for (const f of watch) f() }
export const isDark = () => (get() === 'system' ? dark.matches : get() === 'dark')
export function setTheme(t: Theme) {
  root.dataset.switching = ''; if (t === 'system') delete root.dataset.theme; else root.dataset.theme = t
  try { if (t === 'system') localStorage.removeItem('educrm-theme'); else localStorage.setItem('educrm-theme', t) } catch { /* It still works until the page closes. */ }
  paint(); void root.offsetHeight; requestAnimationFrame(() => requestAnimationFrame(() => { delete root.dataset.switching }))
}
dark.addEventListener('change', paint); addEventListener('storage', (e) => { if (e.key === 'educrm-theme') { if (e.newValue) root.dataset.theme = e.newValue; else delete root.dataset.theme; paint() } }); paint()
const on = (f: () => void) => { watch.add(f); return () => { watch.delete(f) } }
/** One press between light and dark. */
export function ThemeButton({ className = 'icon white' }: { className?: string }) { const d = useSyncExternalStore(on, isDark); return <button type="button" className={className} aria-label={d ? 'Use light mode' : 'Use dark mode'} data-tip="theme" onClick={() => setTheme(d ? 'light' : 'dark')}>{d ? <Sun size={19} /> : <Moon size={19} />}</button> }
export function ThemePick() {
  const t = useSyncExternalStore(on, get)
  return <div className="theme-pick" role="group" aria-label="Appearance" onClick={(e) => e.stopPropagation()}>{([['light', 'Light', Sun], ['dark', 'Dark', Moon], ['system', 'Auto', Monitor]] as [Theme, string, typeof Sun][]).map(([k, l, I]) => <button key={k} type="button" aria-pressed={t === k} onClick={() => setTheme(k)}><I size={16} />{l}</button>)}</div>
}
