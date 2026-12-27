export function normalisePhone(raw: string): string | null {
  let d = raw.replace(/\D/g, '')
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2)
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1)
  return d.length === 10 ? `+91${d}` : null
}
export function normaliseEmail(raw: string): string | null {
  const e = raw.trim().toLowerCase()
  return /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/.test(e) && e.length <= 200 ? e : null
}
export const maskPhone = (p: string) => `+91 ••••• ••${p.slice(-3)}`
export function maskEmail(e: string) {
  const [u, d] = e.split('@')
  return `${u[0]}•••@${d[0]}•••${d.slice(d.lastIndexOf('.'))}`
}
const EMAIL = /[^\s@<>()"',;|]+@[^\s@<>()"',;|]+\.[a-z]{2,}/gi
// A run of digits with anything except letters between them: spaces, new lines, dashes, dots, commas or symbols.
const RUN = /(?:₹\s?|\+)?\d(?:[^\p{L}\d]{0,10}\d)*/gu
const JOINED = /(?<!\d)\d{5}\s*[xXoO]\s*\d{5}(?!\d)/g // 98765x43210
// An address with spaces, or with "at" and "dot" spelled out. A plain "at kaveri.edu" is a website and stays.
const SPACED = /[\w.+-]{2,}\s*(?:@|\(at\)|\[at\]|\bat\b)\s*(?:gmail|yahoo|outlook|hotmail|rediffmail|icloud|proton(?:mail)?|live)\s*(?:\.|\bdot\b)\s*(?:com|co\s*\.\s*in|in|me|net)\b|[\w.+-]{2,}\s*@\s*[\w-]{2,}(?:\s*\.\s*com|\.(?:org|net|edu|in|ac\.in|co\.in))\b|[\w.+-]{2,}\s+at\s+[\w-]{2,}\s+dot\s+(?:com|in|org|net|edu|co dot in)\b/gi
// Things that look like long numbers but are ordinary in admissions work.
const ORDINARY = [
  /(?<!\d)\d{1,6}\s?[x×]\s?\d{1,4}\s?=\s?₹?\s?[\d,]{1,12}(?!\d)/gi, // 12500 x 24 = 300000
  /₹\s?\d{1,3}(?:,\d{2,3})*,\d{3}(?!,?\d)/g, /(?<![\d,])\d{1,2}(?:,\d{2}){0,2},000(?!,?\d)/g, // ₹11,80,000 and 10,00,000
  /(?<!\d)20\d\d\s?[-–/]\s?(?:20)?\d\d(?![-/.]?\d)/g, // the year 2026-27
  /(?<!\d)20\d\d-(?:0\d|1[0-2])-[0-3]\d(?!\d)/g, /(?<!\d)[0-3]?\d([/.-])(?:0?\d|1[0-2])\1(?:20)\d\d(?!\d)/g, /(?<!\d)[0-3]?\d([/-])(?:0?\d|1[0-2])\1\d\d(?!\d)/g, /(?<![\d.])(?:[01]?\d|2[0-3])[:.][0-5]\d(?![\d.])/g, // dates and times
  /(?<!\d)(?!91)\d{3}(?:, \d{3}){2,}(?!,?\s?\d)/g, // rooms 101, 102, 103
  /(?<!\d)20[2-3]\d(?!\d)/g, // a year
  /(?<![\d,.])\d\)(?=\s)/g, // 1) 2) 3)
]
const MARKS = [/(?<!\d)1[0-2]\s?:/g, /(?<!\d)\d{1,3}(?:\.\d{1,2})?(?:, \d{1,3}(?:\.\d{1,2})?){2,}(?!,?\s?\d)/g] // Ten digits in pairs can also be a phone number, so the words before must say that these are marks.
const ZEROES = [0x0660, 0x06f0, 0x0966, 0x09e6, 0x0a66, 0x0ae6, 0x0b66, 0x0be6, 0x0c66, 0x0ce6, 0x0d66]
const ascii = (ch: string) => { const c = ch.codePointAt(0)!, z = ZEROES.find((x) => c >= x && c < x + 10); return z ? String(c - z) : ch }
const digits = (t: string) => t.replace(/\D/g, '').length
/** Removes phone numbers and email addresses from free text before it is stored, shown or read by a model. */
export function scrub(text: string) {
  let found = 0
  const clean = text
    .normalize('NFKC').replace(/\p{Cf}/gu, '').replace(/\p{Nd}/gu, ascii)
    .replace(EMAIL, () => { found++; return '[email hidden]' }).replace(SPACED, () => { found++; return '[email hidden]' }).replace(JOINED, () => { found++; return '[phone hidden]' })
    // Ordinary only if nothing is left over once dates, amounts and marks are taken away.
    .replace(RUN, (m, at: number, all: string) => { if (digits(m) < 10 || !digits([...ORDINARY, ...(/\b(marks?|scores?|scored|percent|percentile|subjects?|results?|grades?|got|class|semesters?|jee|cat|cuet|mat|xat)\b[^.\n]{0,40}$/i.test(all.slice(0, at)) ? MARKS : [])].reduce((t, r) => t.replace(r, ' '), m))) return m; found++; return '[phone hidden]' })
  return { clean, found }
}
