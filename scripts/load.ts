/** Simulates counsellors using the desk at once for 20 seconds. In-memory database, one connection, so this is a cautious figure. Usage: tsx scripts/load.ts [seats] */
import { Client, boot, keys } from '../tests/kit.js'
const seats = Number(process.argv[2] ?? 100), kit = await boot(), all: { c: Client; id: string }[] = []
for (let i = 0; i < seats; i++) { const c = new Client(kit.app, await keys()); c.ip = `10.0.${i >> 5}.${i}`; const r = await c.raw('POST', '/api/demo/start', { publicKey: c.k.publicKey }); c.device = r.json.device; all.push({ c, id: (await c.api('GET', '/queue')).json.students[0].id }) }
const times: number[] = []; let bad = 0; const end = Date.now() + 20_000, cpu = process.cpuUsage()
const every = async (ms: number, fn: () => Promise<{ status: number }>) => { await new Promise((r) => setTimeout(r, Math.random() * ms)); while (Date.now() < end) { const t = performance.now(), r = await fn(); times.push(performance.now() - t); if (r.status !== 200) bad++; await new Promise((x) => setTimeout(x, ms)) } }
await Promise.all(all.flatMap(({ c, id }) => [every(4000, () => c.api('GET', `/students/${id}/stamp`)), every(8000, () => c.api('GET', '/queue')), every(20_000, () => c.api('GET', `/students/${id}`)), every(60_000, () => c.api('POST', `/students/${id}/messages`, { channel: 'whatsapp', body: 'Hello' }))]))
times.sort((a, b) => a - b); const used = process.cpuUsage(cpu)
console.log(JSON.stringify({ seats, requests: times.length, per_second: Math.round(times.length / 20), failed: bad, median_ms: Math.round(times[times.length >> 1]!), p95_ms: Math.round(times[Math.floor(times.length * 0.95)]!), cpu_cores_used: +((used.user + used.system) / 20e6).toFixed(2), memory_mb: Math.round(process.memoryUsage().rss / 1e6) }))
process.exit(0)
