# EduCRM security note

**What it protects.** Student records and contacts, against staff who copy data out, stolen sign-ins, outside attackers and careless mistakes.

**No data leaves the office**

| Rule in the case | How EduCRM enforces it, on the server |
|---|---|
| Registered devices only | Each device makes a P-256 key that its browser will not export. Every request is signed with the time and a one-time number. A stolen session, an altered request or a repeat is refused. Managers register devices with a single-use code and can remove them at once. |
| Office network only | The server compares the caller's address with the institution's list on every request. Forged address headers are ignored. |
| Contacts stay masked | Contacts are sealed with AES-256-GCM in a separate table. The database role used for staff has no permission to read them. No route returns a full number to any role. A broker opens one contact, passes it to the provider and drops it. Numbers and emails written in messages and notes are hidden before storage. |
| Bulk export blocked | There is no export. Lists give 25 students and refuse other sizes. Counsellors can open, or ask the assistant about, 40 different records in ten minutes and 150 a day. |
| Every view logged | The entry is written in the same transaction as the read, so a record cannot be opened without it. Entries are chained with keyed seals. The application cannot change or delete them, and the check finds edits, gaps and a cut-off end. |

**Who may do what.** Each person has one account and one role: counsellor, Team Lead or manager. One table of 23 permissions decides for every route, and Postgres row-level security repeats the limit: own students, own team, or the institution. Nobody can change their own role. Every change names the version it was based on, so two people cannot overwrite each other. Only the practice office can switch roles.

**Real channels.** Provider keys are sealed with AES-256 on the server and never shown again. A provider's report needs a valid signature or a secret address, and only the institution that owns the account receives it. A call's result is asked from Exotel again, not believed. Practice and test institutions can never send a real message. A manager sees the recipient and the text before a test goes out.

**AI.** Permission is checked first. The model then gets one note, or one record this person may already open, after the contact filter. It has no tools and no database. Details must quote the text. Figures, waivers, seats and links that the record does not support are dropped. A person approves before anything is saved. Models run on Ollama on an office computer, which calls the server with its own device key. No port is opened, and only the computer that received a task can answer it. Without AI, fixed rules carry on, labelled as rules.

**Evidence, 27 December 2026.** 235 automated tests pass. 17 of 17 attacks on the public site and 29 of 29 from inside ten test accounts were refused. 110 records asked for at once gave exactly 80, the Team Lead's limit. Three rounds by an independent AI reviewer confirmed 17, 13 and 12 faults. All are fixed or listed below. [Test results](EVIDENCE.md) has the details.

**What we do not claim**

- A person can still photograph a screen, or get a number past the text filter by writing it in words or splitting it up with words.
- A browser key proves possession of the device's browser profile. It does not prove the device is healthy. A real rollout should add managed device certificates (mutual TLS) and disk encryption.
- An office network check is only as good as the network. Guest Wi-Fi needs a separate address.
- No real provider account has been connected yet, and no outside security company has tested EduCRM. There is no second factor at sign-in.
- A model can still misread a note or word an answer wrongly, and the list of blocked claims cannot be complete. That is why it shows its sources and a person decides.
- Names stay in the text a model reads. The model runs in the office, so they do not leave it.
- The public chat does not verify phone numbers. Staff see "Not confirmed" when a number matches an existing student. A one-time code would close this.
- Someone who controls both the database and the server key could rewrite the record. Copying the latest seal elsewhere each day would expose that.
- The same list opened again within ten minutes adds no second list entry. Opening a student always does.
- This prototype supports the security duties in the DPDP Rules, 2025. It is not a compliance certificate. Consent notices, retention, breach reporting and student rights still need work with the institution.

**The public site is not a real institution.** It holds only invented students, on free plans outside India. Each visitor gets a separate workspace that is removed after about 48 hours, and the visitor's own network plays the part of the office. Real students belong on a server the institution controls: [Private deployment](DEPLOYMENT.md).
