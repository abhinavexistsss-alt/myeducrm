# Private deployment

The public site and a real institution are two different things.

| | Public practice site | A real institution |
|---|---|---|
| Students | Invented only | Real |
| Where it runs | Vercel and Neon, free plans, Singapore | One server the institution controls, in India |
| Who can enter | Anybody, into their own practice office | People with an invitation, on a registered device, on the office network |
| Roles | One visitor can switch | One account, one role, set by the manager |
| Messages | Simulated | The institution's own accounts |
| AI | Off, unless the visitor connects their own Ollama | Required before opening |

**Do not put real students on the public site.** Its server and database belong to a demonstration.

## The parts

- **Server.** One small Linux computer or virtual machine with Node.js 22, in the office or an Indian data centre. The [cost sheet](EduCRM-cost-per-seat.xlsx) uses 2 processors and 2 GB of memory. In our load test on a laptop, 100 counsellors used about a quarter of one processor. Measure again on your own server.
- **Database.** Postgres 16 or later on the same machine, or a managed one in India. Turn on disk encryption and daily backups.
- **Reverse proxy.** Caddy or nginx with a certificate. It must replace `X-Real-IP` with the caller's own address. Set `TRUSTED_PROXY` to the proxy's address.
- **AI computer.** One office computer with 16 GB of memory, running Ollama and `npm run connector`. It calls the server. Nothing calls it, so no port is opened and Ollama listens only to itself.

## Before the first student

1. Make a new `EDUCRM_MASTER_KEY`. Keep a copy in the institution's password manager, away from the database backups.
2. Leave out `EDUCRM_DEMO`, `EDUCRM_INSECURE_COOKIES` and `EDUCRM_LOCAL_ADMIN`.
3. Allow only ports 80 and 443 from outside. Keep Postgres and Node.js on the machine's own address.
4. Give the office a fixed internet address, or run the server inside the office network. Put guest Wi-Fi on a different address.
5. Run `npm run setup-code`, open `/setup`, and follow the ten steps.
6. Remove a person's account and device on the day they leave. Both take effect at once.
7. Copy the newest seal of the access record somewhere else each day.

## Still needed before real use

These are not built: a one-time code for students in the public chat, consent and retention tools, managed device certificates, a second factor at sign-in, and an outside penetration test. The [security note](SECURITY-NOTE.md) says what each one would close.
