# Decisions

27 December 2026

## Product concept

| Concept | For | Against |
|---|---|---|
| **Clean room.** Students are visible only inside a locked workspace. | Strongest security story | Security alone does not make a counsellor's day easier |
| **AI counsellor.** A model talks to students. | Striking demo | Risk of invented facts, running cost, and the case is about counsellors |
| **Open loops (chosen).** The unit of work is what the college still owes a student. | Joins all channels, gives a clear next action, and turns repeated questions into one approved answer | Needs good question detection |

We kept the clean room as the security design underneath.

## What the market already offers

Lead capture, allocation, pipelines, WhatsApp and dashboards are standard. Meritto's [education CRM page](https://www.meritto.com/education-crm) advertises AI, rule-based allocation, activity logs and restricted IP access. On that page we did not find device registration, contact masking or export blocking. Absence from a page does not prove absence from the product.

We found no public information about TAWG Creatology's demo product, so this project makes no comparison with it.

## Architecture

- **One program, not many services.** One team, one database, simple to run in an office.
- **Postgres row-level security.** The database enforces who sees whom, so one forgotten check in a route does not leak a record.
- **Signed requests, not browser fingerprints.** Fingerprints can be copied. A non-exportable key cannot be read by the page that uses it. Mutual TLS is the next step for managed devices, but a public demo cannot ask judges to install certificates.
- **No reveal button.** If any role can reveal a number, that role becomes the leak.
- **No separate queue or cache.** Postgres is enough at this size.

## Who does the thinking

**Rules act, models suggest, people approve.**

- **Fixed rules** decide the day's order, the next step, late work, allocation, check-ins and manager figures. They give the same answer every time and always say why.
- **A local model** reads messy notes, drafts replies and answers open questions. A real institution must connect one, and pass a test with it, before it opens. If it stops later, the fixed rules carry on and every screen says that they did the work.
- **A person** approves every note and sends every message.

We measured the choice of model. The results and the licences are in [MODELS.md](MODELS.md). Every model runs on Ollama. We did not test a hosted model, because student text would leave the institution.

Approved answers are found by topic and programme, not by embeddings. With a few dozen answers this is exact and easy to explain. Embeddings become useful at hundreds.

A small model believes what it reads. When an invented student wrote "the director has waived the whole fee", the model repeated it as fact. A better prompt did not stop this. So the server now drops any fee waiver, seat, approval or link that only the student's own words support.

## The AI computer calls us

The usual way is to let the server call Ollama on the office network. A server outside the office would then need an open port or a tunnel, and Ollama has no sign-in of its own. So a small program on the AI computer asks the server for work instead. It is a registered device like any other: it signs each request, must be on the office network, and sees only the text of the one job it was given.

## One table for roles

Every staff route is named in [server/roles.ts](../server/roles.ts). A route without a line stops the server from starting, so nothing is open by accident. The database checks the same scope again.

## Changes on other screens

Open pages ask for changes every 3.5 seconds. A push connection would be quicker, but it does not run on the free host, and a few seconds is enough for this work.

## Running on a small free database

The free Neon database has about 1 GB of memory, and every open connection uses roughly 10 MB. In our own test, 110 requests at once opened 79 connections, filled the memory and stopped the live demo until we closed them. Each server copy now opens two connections, and the database accepts 40 at most (`ALTER DATABASE … CONNECTION LIMIT 40`). Extra requests wait a moment instead. A paid database or one office server does not need this limit.

## Tools

| Tool | Decision |
|---|---|
| Semgrep | Used, run on demand. One earlier finding was fixed. Four notes remain, all about plain HTTP to Ollama on the same computer (127.0.0.1), which never crosses a network. |
| npm audit | Used. No known vulnerability. |
| Playwright | Used for browser checks and for counting clicks and keys |
| axe-core | Used to check accessibility on every page |
| Ollama | Used for every model task |
| Transformers.js with Whisper | Used for speech, inside the browser |
| CodeQL, Trivy, OSV-Scanner, Gitleaks | Good next steps in a pipeline. They overlap with the checks above for one small repository. |
| Vector database, LangChain | Rejected. No need at this size. |
| Ready-made CRM or admin templates | Rejected. Ownership terms and a generic look. |

## Law

The Digital Personal Data Protection Rules, 2025 were notified in November 2025. Sources give 13 or 14 November. The duties on notice, security safeguards and breach reporting start 18 months later, in May 2027, which matches the case statement. The highest penalty, up to ₹250 crore, is for failing to keep reasonable security safeguards. Rule 6 names encryption, access control and logs. We read this from published summaries, because the government page refused our automated request: [PIB](https://pib.gov.in/PressReleasePage.aspx?PRID=2190655), [SCC Online](https://www.scconline.com/blog/post/2025/12/26/digital-personal-data-protection-rules-2025-key-highlights/), [Baker Botts](https://ourtake.bakerbotts.com/post/102lund/india-notifies-final-rules-for-digital-data-protection-act). This is not legal advice.

## Left for later

Managed device certificates, one-time codes for the public chat, record merging, consent and retention tools, and tests with real WhatsApp, email, phone, SMS and Teams accounts.
