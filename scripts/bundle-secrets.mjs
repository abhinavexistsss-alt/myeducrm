/** Fails when the built pages hold a source map, a private setting's value, or something shaped like a provider key. It never prints a value. */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
const files = readdirSync('dist', { recursive: true }).map((f) => `dist/${f}`).filter((f) => /\.(js|css|html|json|map|svg)$/.test(f)), bad = []
const shapes = [/-----BEGIN [A-Z ]*PRIVATE KEY/, /postgres(?:ql)?:\/\/[^\s"'`]+:[^\s"'`]+@/, /\bAKIA[0-9A-Z]{16}\b/, /\bGOCSPX-[\w-]{20,}/, /\bgh[pousr]_[A-Za-z0-9]{30,}/, /\bEAA[A-Za-z0-9]{60,}/, /\bnpg_[A-Za-z0-9]{10,}/, /\bvc[a-z]_[A-Za-z0-9]{24,}/]
const names = /KEY|TOKEN|SECRET|PASSWORD|DATABASE|POSTGRES|PG/, own = ['.env', '.env.local'].filter(existsSync).flatMap((f) => readFileSync(f, 'utf8').split('\n')).flatMap((l) => { const m = l.match(/^([A-Z0-9_]+)=["']?(.*?)["']?\s*$/); return m && names.test(m[1]) && m[2].length >= 16 ? [m] : [] })
for (const f of files) { const t = readFileSync(f, 'utf8'); if (f.endsWith('.map')) bad.push(`${f}: a source map`); for (const s of shapes) if (s.test(t)) bad.push(`${f}: looks like a key (${s.source.slice(0, 18)})`); for (const [, name, value] of own) if (t.includes(value)) bad.push(`${f}: holds the value of ${name}`) }
console.log(bad.length ? bad.join('\n') : `${files.length} built files checked. No secret and no source map found.`); process.exit(bad.length ? 1 : 0)
