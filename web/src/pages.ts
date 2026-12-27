import { BookOpenCheck, Building2, ChartNoAxesColumn, Cpu, Hourglass, House, KeyRound, RadioTower, ShieldAlert, ShieldCheck, Sparkles, UserRoundCog, Users, UsersRound, Zap, type LucideIcon } from 'lucide-react'
import type { Me } from './ui'
/** Every page, the permission it needs, and where it is listed. The server checks the same permission again on every request. */
export interface Page { key: string; name: (role: Me['role']) => string; icon: LucideIcon; needs: string; only?: Me['role'][]; group?: 'institution' }
const p = (key: string, name: string | ((r: Me['role']) => string), icon: LucideIcon, needs: string, x: Partial<Page> = {}): Page => ({ key, name: typeof name === 'string' ? () => name : name, icon, needs, ...x })
export const PAGES: Page[] = [
  p('day', 'My day', House, 'list', { only: ['counsellor'] }), p('today', 'Today', House, 'oversee'),
  p('students', (r) => (r === 'counsellor' ? 'My students' : 'Students'), Users, 'list'), p('waiting', 'Waiting list', Hourglass, 'claim'), p('team', (r) => (r === 'lead' ? 'My team' : 'Teams'), UsersRound, 'oversee'),
  p('copilot', 'Copilot', Sparkles, 'ask'), p('answers', 'Answers', BookOpenCheck, 'answers'), p('results', 'My results', ChartNoAxesColumn, 'results', { only: ['counsellor'] }), p('automations', 'Automations', Zap, 'rules'),
  p('institution', 'Institution', Building2, 'setup'),
  p('people', 'People', UserRoundCog, 'people', { group: 'institution' }), p('channels', 'Channels', RadioTower, 'channels', { group: 'institution' }), p('ai', (r) => (r === 'manager' ? 'Local AI' : 'My AI model'), Cpu, 'ask', { group: 'institution' }), p('security', 'Security', ShieldCheck, 'security', { group: 'institution' }), p('roles', 'Roles', KeyRound, 'self', { group: 'institution' }), p('break-in', 'Attack tests', ShieldAlert, 'security', { group: 'institution' }),
]
export const pagesFor = (me: Me) => PAGES.filter((x) => me.can.includes(x.needs) && (!x.only || x.only.includes(me.role)) && (x.key !== 'ai' || me.role === 'manager' || me.ai.device))
