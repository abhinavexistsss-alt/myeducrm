# EduCRM

An admissions desk where every conversation reaches one timeline and student contacts never leave the office.

**Live demo:** https://educrm-alpha.vercel.app (no sign-in needed, invented students only)

Built for TAWG Creatology's EduCRM problem statement, NOVA '26 AI Hackathon, IIM Bangalore.

## The idea

Most admissions software tracks what stage a student is in. EduCRM tracks **what the college still owes each student**: a question nobody answered, or a call somebody promised.

- A counsellor opens EduCRM and sees who is next, why, and a message that is ready to send.
- A call or a rough note becomes a summary, details and the next follow-up. The counsellor approves it.
- Taking over a student means reading a few lines, each one linked to the message it came from.
- Managers and Team Leads see a short list of decisions, each with one button. Every number opens exactly the students it counts.
- One student has one counsellor. When a student moves, both counsellors, their Team Lead and the manager see it within seconds.
- Calls and messages go through a broker. Nobody sees a full number, so there is no list worth copying.

**Rules act, models suggest, people approve.** A real institution connects its own AI computer, running [Ollama](https://ollama.com), before it opens. The AI reads rough notes, drafts replies and answers questions about a record. No student text goes to an outside AI service. When the AI computer is off, fixed rules carry on, and the screen says so.

## Try it in four minutes

1. Open the live demo and choose **Open the practice office**. It opens as the manager, and a short tour starts. AI answers, connections and test messages there are demos and say so. Your browser becomes a registered device of your own practice college.
2. On **My day**, read the first student's next step and send the prepared message.
3. Open **Riya Sharma** under **My students**. The brief says what she wants, what worries her and what was promised. Choose a source to see the message behind it.
4. Choose **Call**, **End call**, then **We talked**. Check the prepared record and approve it. The demo has no telephone line, so the call is invented and says so.
5. Choose **Copilot** and ask a question about a student. The answer says whether fixed rules or an AI model wrote it.
6. Switch to **Manager**. Answer the question that most students are waiting for. Switch back: the answer is now in the counsellors' prepared messages.
7. Choose **Institution**, then **Security**, and run the attacks.
8. In **Channels**, open the student chat in another window and write to the college. It reaches a counsellor in seconds.

Only the practice office can switch roles. In a real or test institution each person has their own account, and nobody can change their own role.

If your network changes, the demo closes student data. That is the office rule working. The page offers to make your new network the demo office.

Point at a control, or press the **?** beside a heading, to see what it does. Each role has its own short tour, under **Guide**.

## Run it

You need Node.js 22 or later.

```bash
git clone https://github.com/abhinavexistsss-alt/educrm.git
cd educrm
npm ci
cp .env.example .env
```

Put a key in `.env` after `EDUCRM_MASTER_KEY=`. This makes one:

```bash
openssl rand -hex 32
```

```bash
npm run build
npm start
```

Open http://localhost:8787. Without `DATABASE_URL` it uses an embedded Postgres in `.data`, so there is nothing else to install.

**Settings.** `.env.example` lists every setting. The server reads them, and none reaches the browser.

| Setting | Needed | What it is |
|---|---|---|
| `EDUCRM_MASTER_KEY` | Always | Seals contacts and the access record |
| `DATABASE_URL` | On a real server | Postgres address |
| `EDUCRM_DEMO` | For the public demo | `1` opens the practice office |
| `PUBLIC_URL` | For real channels | This site's own address |
| `OLLAMA_URL` | Optional | Ollama on the same computer or office network |

**While developing.** Run `npm start` for the API and `npm run dev` for pages that reload as you edit.

**Deploy.** On Vercel, add `EDUCRM_MASTER_KEY` and `DATABASE_URL` as environment variables and run `npx vercel deploy --prod`. The pages are static files and the API is one server function, `api/index.ts`. No other host is needed.

**Synthetic data.** The demo button creates 48 invented students in [server/seed.ts](server/seed.ts). Phone numbers start with 55, which Indian mobile numbers never do.

**As a real institution.** Remove `EDUCRM_DEMO` from `.env`, put the server behind HTTPS, and make a setup code:

```bash
npm run setup-code
```

Open `/setup` on the first manager's computer and enter the code. Ten steps follow: institution, office network, teams, people, programmes, answers, AI, channels, a check and a summary. Each says why it is needed. EduCRM opens only after a real AI test has passed. [Private deployment](docs/DEPLOYMENT.md) covers the server itself.

**With ten test accounts.** This makes a test institution with one manager, two Team Leads, seven counsellors and invented students. The passwords go to `.accounts/`, which Git ignores.

```bash
npm run accounts -- create
```

**With local AI.** Install Ollama on one office computer with 16 GB of memory. Open **Institution, Local AI**, press **Get a code**, and run the command it shows there. We recommend Qwen 3.5 4B, a 3.3 GB download. [How we chose](docs/MODELS.md).

**With real channels.** [Connecting real channels](docs/CONNECT.md) lists every setting and where it comes from.

## Check it

| Command | What it does |
|---|---|
| `npm test` | 235 tests: the ten everyday jobs, permissions, the limits on AI, and every attack that ever worked |
| `npm run typecheck` | Type check |
| `npm run lint` | Lint |
| `npm run check:bundle` | Fails if the built pages hold a secret or a source map |
| `npm run check:live -- <address>` | Attacks a running site from outside a browser |
| `npm run check:browser -- <address> <folder>` | Walks every screen in Chrome, compares each number with its list and saves pictures |
| `npm run check:effort` | Counts the clicks and keys that everyday jobs need |
| `npm run check:models -- rules qwen3.5:4b-q4_K_M` | Compares models on invented notes and questions |
| `npm run check:load -- 100` | 100 counsellors working at once for 20 seconds |

## Seven channels, honestly

| Channel | Built | Tested with |
|---|---|---|
| Web chat | Both ways | Real use on the live site |
| Walk-in | Front desk form | Real use on the live site |
| WhatsApp | Meta or WATI, connected inside EduCRM: send, templates, replies, delivery and read reports | The providers' documented formats. **No real account yet** |
| Email | Any Gmail, Workspace, Zoho or Yahoo mailbox with an app password, or Google sign-in: send, read replies and bounces | A stand-in mail server and Google's documented formats. **No real mailbox yet** |
| Calls | Exotel click to call, with the result and length | Exotel's documented formats. **No real account yet** |
| SMS | An office Android phone (free app), or Exotel with a DLT template | The services' documented formats. **No real account yet** |
| Video | Jitsi room (free, no account for students) or a Microsoft Teams link | Jitsi: rooms are made and the link is sent. Teams: documented formats, **no real account yet** |

A real institution sees "Not configured" until its own account is connected. The practice office and test institutions show "Simulated", and the server refuses to send from them. "Accepted by the provider" and "Delivered" are always shown as different things.

## How it is built

![Architecture](docs/architecture.svg)

One TypeScript program: a React interface, a Hono API and Postgres. The live demo runs on Vercel and Neon. The same code runs on one small office or cloud server.

**Stack:** TypeScript, React 19, Vite, Hono, Zod, Postgres (Neon live, PGlite locally), Vitest, Playwright, Ollama.

### How local AI is reached

```mermaid
sequenceDiagram
  participant B as Counsellor's browser
  participant S as EduCRM server
  participant C as Connector on the office AI computer
  participant O as Ollama (127.0.0.1)
  B->>S: Signed request for a draft
  S->>S: Check role, take out phone numbers and emails, seal the task
  C->>S: Signed request, asks for work
  S-->>C: One task
  C->>O: Run the model
  O-->>C: Raw answer
  C->>S: Signed answer
  S->>S: Check quotes and figures against the record
  S-->>B: Draft for a person to approve
```

The AI computer only makes outgoing calls, so Ollama is never open to the internet. The practice office uses labelled demo answers instead.

| Folder | Contents |
|---|---|
| `server/app.ts` | Routes and the checks before them |
| `server/schema.sql` | Tables, database roles and row-level security |
| `server/gateway.ts` | Channel gateway, allocation and the contact broker |
| `server/roles.ts` | Who may do what. The only place that decides it |
| `server/roster.ts` | The groups behind every count and every list |
| `server/providers.ts`, `server/deliver.ts` | WATI, Meta, Gmail, Exotel and Teams, and what each really reported |
| `scripts/connector.ts` | The small program on the office AI computer |
| `server/audit.ts` | The sealed access record |
| `server/next.ts`, `server/assist.ts` | The next step, the brief and answers from the record |
| `server/auto.ts` | Automations and the manager's decisions |
| `server/ai.ts`, `server/copilot.ts` | What a model may read, and the checks on what it writes |
| `web/src` | Interface |
| `tests` | Tests |

## Security

Only registered devices on the office network reach student data. Roles are checked on the server and again in the database, contacts are masked, export does not exist and views are recorded. [SECURITY.md](SECURITY.md) explains the protections, the known limits and how to report a problem.

## Documents

- [Security note](docs/SECURITY-NOTE.md), also as a [one-page PDF](docs/SECURITY-NOTE.pdf)
- [Test results](docs/EVIDENCE.md): ten accounts, ten situations, and what is still untested
- [Private deployment](docs/DEPLOYMENT.md) and [connecting real channels](docs/CONNECT.md)
- [What was wrong and what changed](docs/AUDIT.md), with clicks and keys before and after
- [Choosing a local model](docs/MODELS.md)
- [Decisions, comparisons and sources](docs/DECISIONS.md)
- [Design system](DESIGN.md) and [product brief](PRODUCT.md)
- [Cost per seat](docs/EduCRM-cost-per-seat.xlsx): ₹16.22 per counsellor a month at 100 seats, with the AI computer's electricity, before calls and messages
- [Third-party software](docs/THIRD-PARTY.md)

## Ownership

The case statement says submitted code becomes TAWG Creatology's property. Third-party packages stay under their own licences.
