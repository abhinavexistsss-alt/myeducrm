import { createApp } from '../server/app.js'
import { openDb } from '../server/start.js'

let ready: Promise<ReturnType<typeof createApp>> | undefined
/** The hosting edge sets this header itself and drops any copy a visitor sends. */
const boot = async () => createApp({ db: await openDb(), demo: process.env.EDUCRM_DEMO === '1', secureCookies: true, clientIp: (c) => (c.req.header('x-vercel-forwarded-for') ?? '0.0.0.0').split(',')[0].trim() })
export default { async fetch(req: Request) { return (await (ready ??= boot().catch((e) => { ready = undefined; throw e }))).fetch(req) } }
