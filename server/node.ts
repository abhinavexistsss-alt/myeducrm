import { Hono } from 'hono'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { getConnInfo } from '@hono/node-server/conninfo'
import { readFileSync } from 'node:fs'
import { createApp } from './app.js'
import { openDb } from './start.js'

const db = await openDb()
await db.migrate()
const proxy = process.env.TRUSTED_PROXY // The reverse proxy's own address. Only then is X-Real-IP believed.
const clean = (ip: string) => ip.replace(/^::ffff:/, '')
const app = createApp({
  db, demo: process.env.EDUCRM_DEMO === '1', secureCookies: process.env.EDUCRM_INSECURE_COOKIES !== '1',
  clientIp: (c) => { const peer = clean(getConnInfo(c).remote.address ?? '0.0.0.0'); if (!proxy && /^(127\.|::1$)/.test(peer) && (c.req.header('x-forwarded-for') || c.req.header('x-real-ip') || c.req.header('forwarded'))) return '0.0.0.0' // A proxy nobody told us about: treat the visitor as unknown, never as this computer.
    return proxy && peer === proxy ? clean(c.req.header('x-real-ip') ?? peer) : peer },
})
const headers: { key: string; value: string }[] = JSON.parse(readFileSync('vercel.json', 'utf8')).headers[0].headers
const site = new Hono()
site.use('*', async (c, next) => { await next(); for (const h of headers) c.header(h.key, h.value) })
site.route('/', app)
site.use('*', serveStatic({ root: './dist' }))
site.get('/assets/*', (c) => c.text('Not found', 404)) // An old page file must never be answered with a web page
site.get('*', serveStatic({ path: './dist/index.html' }))
const port = Number(process.env.PORT ?? 8787)
serve({ fetch: site.fetch, port, hostname: process.env.HOST ?? '127.0.0.1' }, () => console.log(`EduCRM on http://localhost:${port}`))
