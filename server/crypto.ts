import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, scrypt, timingSafeEqual, webcrypto } from 'node:crypto'

let master: Buffer | null = null
export function setMasterKey(hex: string) {
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error('EDUCRM_MASTER_KEY must be 64 hexadecimal characters')
  master = Buffer.from(hex, 'hex')
}
const key = (purpose: string) => {
  if (!master) throw new Error('EDUCRM_MASTER_KEY is not set')
  return Buffer.from(hkdfSync('sha256', master, Buffer.alloc(0), `educrm:${purpose}`, 32))
}
export const token = (bytes = 32) => randomBytes(bytes).toString('base64url')
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')
export const hmac = (purpose: string, s: string) => createHmac('sha256', key(purpose)).update(s).digest('hex')
export function safeEqual(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

/** AES-256-GCM. The tenant, student and field are bound in, so a ciphertext moved to another row will not open. */
export function seal(plain: string, bound: string) {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', key('contact'), iv)
  c.setAAD(Buffer.from(bound))
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()])
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64')
}
export function open(sealed: string, bound: string) {
  const raw = Buffer.from(sealed, 'base64')
  const d = createDecipheriv('aes-256-gcm', key('contact'), raw.subarray(0, 12), { authTagLength: 16 })
  d.setAAD(Buffer.from(bound))
  d.setAuthTag(raw.subarray(12, 28))
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8')
}

const scryptAsync = (pw: string, salt: Buffer) => new Promise<Buffer>((ok, no) =>
  scrypt(pw, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (e, k) => (e ? no(e) : ok(k))))
export async function hashPassword(pw: string) {
  const salt = randomBytes(16)
  return `${salt.toString('base64')}.${(await scryptAsync(pw, salt)).toString('base64')}`
}
export async function checkPassword(pw: string, stored: string) {
  const [salt, want] = stored.split('.')
  return safeEqual((await scryptAsync(pw, Buffer.from(salt, 'base64'))).toString('base64'), want)
}

/** Checks a request signature made by the device's non-exportable P-256 key. */
export async function verifyDevice(jwk: JsonWebKey, message: string, sigB64: string) {
  try {
    const { kty, crv, x, y } = jwk
    if (kty !== 'EC' || crv !== 'P-256') return false
    const k = await webcrypto.subtle.importKey('jwk', { kty, crv, x, y }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
    return await webcrypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, k, Buffer.from(sigB64, 'base64'), Buffer.from(message))
  } catch { return false }
}

export function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().filter((k) => (v as any)[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stable((v as any)[k])}`).join(',')}}`
  return JSON.stringify(v ?? null)
}
