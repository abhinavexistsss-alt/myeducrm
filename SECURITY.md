# Security policy

## Report a problem

Use **Security, Report a vulnerability** on this GitHub repository. Please do not open a public issue, and do not include real student details. Say which address or file is affected and how to repeat the problem.

The version on `main`, which the live demo runs, is the one that receives fixes.

## Where things run

- **Browser:** the pages in `web/src`. They hold no key, database address or provider account.
- **Server:** the Hono API in `server/`. On Vercel it is one function, `api/index.ts`, in Singapore. On an office server it is `server/node.ts`.
- **Database:** Postgres. Only the server connects to it, and row-level security limits what each person's request can read.

## What protects student data

1. Every staff request is signed by a registered device, sent from the office network and tied to a live session. A repeated or old request is refused.
2. One table, `server/roles.ts`, decides what each role may do. Every staff route must be in it, or the server does not start.
3. Requests are checked against strict shapes. Unknown fields are refused, so nobody can set a field the form does not have.
4. Phone numbers and emails are sealed with AES-256-GCM and shown only in part. There is no export.
5. Record views and refused attempts go into a chained access record.
6. Provider reports need a signature or a secret address. All public routes have request limits.
7. Session cookies are `HttpOnly`, `Secure` and `SameSite=Strict`. There is no cross-origin access, and the content policy blocks framing and outside scripts.

## Secrets

Settings are read on the server only, from environment variables. `.env.example` lists the names with no values. Never commit `.env` files. Nothing uses the `VITE_` prefix, which would publish a value. `npm run check:bundle` fails if a built page holds a secret or a source map.

**If a secret leaks:** replace it at the provider first, then in the server's settings, then remove it from Git. `EDUCRM_MASTER_KEY` seals the stored contacts, so replacing it needs the contacts to be sealed again. Do not simply overwrite it.

## Checks on every push

Tests, types, lint, build, Gitleaks, npm audit, OSV-Scanner, Semgrep, CodeQL and OpenSSF Scorecard. Dependabot proposes updates each week.

## Known limits

- Someone allowed to see a record can still photograph the screen. View limits and the access record reduce this and do not prevent it.
- The page's style policy allows inline styles. Scripts have no such exception.
- Whoever runs the server can read its environment and database.
- The public demo holds invented students only. AI answers and messages there are simulated.
- No outside company has tested this system.

The one-page [security note](docs/SECURITY-NOTE.md) has the measurements.
