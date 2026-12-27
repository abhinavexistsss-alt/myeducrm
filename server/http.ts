import type { Context, Hono } from 'hono'
import { z } from 'zod'
import type { Db, Q, Row } from './db.js'
import type { audit, Who } from './audit.js'
import type { Role } from './roles.js'
import type { Member } from './roster.js'
import type { Record_ } from './assist.js'

export interface User { id: string; tenant_id: string; team_id: string | null; name: string; role: Role; sandbox: boolean; pretend: boolean; open: boolean; institution: string; intake: string; session: string; device: string }
export type Env = { Variables: { user: User; who: Who; raw: string } }
export type C = Context<Env>
export interface Options { db: Db; clientIp: (c: Context) => string; demo: boolean; secureCookies: boolean }
export const uuid = z.uuid()
export const Jwk = z.strictObject({ kty: z.literal('EC'), crv: z.literal('P-256'), x: z.string().max(60), y: z.string().max(60) })
export const text = (max: number) => z.string().trim().min(1).max(max)

export class Blocked extends Error {
  constructor(public status: 400 | 401 | 403 | 404 | 409 | 429, public code: string, message: string, public log?: { action: string; student?: string; detail?: Record<string, unknown> }, public extra: Record<string, unknown> = {}) { super(message) }
}
export type Log = (e: Parameters<typeof audit>[3]) => Promise<void>
export interface Settings { on: (rule: string) => boolean; model: string | null; stall: Record<string, number>; programmes: string[]; reply: number; leads: boolean; deviceAi: boolean }
type Handler = (c: C) => Response | Promise<Response>
/** What the route files share. Each staff route is added through `route`, which looks up who may use it in roles.ts. */
export interface Shared extends Options {
  app: Hono<Env>
  route: (name: string, h: Handler) => void
  limit: (bucket: string, max: number, seconds: number) => Promise<void>
  body: (c: C) => any
  tx: <T>(c: C, fn: (q: Q, log: Log) => Promise<T>) => Promise<T>
  system: <T>(c: C, fn: (q: Q, log: Log) => Promise<T>) => Promise<T>
  checkDevice: (c: C) => Promise<Row>
  requireNetwork: (d: Row) => void
  newSession: (q: Q, c: Context, tenant: string, user: string, device: string) => Promise<void>
  mustSee: (c: C, q: Q, id: string) => Promise<Row>
  mayOpen: (c: C, q: Q, st: Row) => Promise<void>
  settings: (q: Q) => Promise<Settings>
  record: (q: Q, st: Row, set: Settings) => Promise<Record_>
  roster: (q: Q, set: Settings, owner?: string | null) => Promise<Member[]>
  /** Records which students' names were shown, and stops anyone who pages through too many. */
  disclose: (c: C, q: Q, log: Log, ids: string[], view: string) => Promise<void>
  sweep: (tenant: string) => Promise<void>
  /** Addresses that always refuse, whoever asks. */
  forbid: (paths: string[], h: Handler) => void
}
