# Test results

27 December 2026. This page says what was tested, how, what the result was, and what is still open. All students are invented.

| Place | What ran there |
|---|---|
| Test institution, on one Mac (Apple M4, 16 GB) | Ten accounts in ten separate browser sessions, each with its own device key. Real local AI: Qwen 3.5 4B in Ollama |
| Public site | The practice office, with a real browser and an attack script |

## The ten accounts

One manager, two Team Leads and seven counsellors in two teams. Each has a separate password and a separate device. `npm run accounts -- create` makes them. The passwords go to a private file that Git and the deployment leave out.

A second set of ten is open on the public site. `npm run my-crm -- practice` registers the browser, connects the AI on the owner's Mac and opens the sign-in page. The AI passed its test there in 12.8 s. **Nobody has signed in to that set yet.**

## Ten situations

| | Situation | Result |
|---|---|---|
| A | Set up an institution from nothing | Done in the browser with a second, empty institution. It opened only after a real AI test, which took 11.0 s. |
| B | A student writes in the public chat | The counsellor and Team Lead saw it after 1.8 s, the manager after 2.2 s. The other seven sessions did not change. |
| C | Call, note, approval, reply | The model read the note in 12.3 s. Nine items without support in the note were dropped. The reply reached the student's chat in 1.4 s. |
| D | A manager moves a student | The new owner saw it after 2.3 s, the manager after 2.4 s. The old owner's page closed after 0.8 s. |
| E | Two people work on one record, two people use the AI | The outdated change was refused and the first one kept. The second AI task showed "1 ahead". They took 10.9 s and 14.4 s. |
| F | The manager reviews the work | Saw the AI note, a masked number, and who moved the student. Team totals added up to the institution's. |
| G | A real WhatsApp message and a real email | **Not done.** No provider account is connected. See below. |
| H | The AI computer stops | Noticed after 41 s. The rules went on, labelled "Found by fixed rules, not by AI". After a restart the AI came back by itself. |
| I | Attacks from inside | 29 of 29 refused, among them a stolen session, a repeated request, another counsellor's student and a self-given promotion. |
| J | Everybody at once, numbers against lists | 38 of 38 numbers opened exactly that many students, in all ten accounts. |

Changes reach other open screens without a refresh. The page asks for news every 3.5 s, and an open student record every 4 s.

## The public site

| Check | Result |
|---|---|
| Attacks from outside a browser: cookies, forged office address, missing signature, management pages as a counsellor, provider reports without a key, private files | 17 of 17 passed. Five full runs in a row |
| Records opened at the same moment | 110 asked for, exactly 80 opened, which is the Team Lead's limit |
| Numbers against lists, for all three roles | 18 of 18 equal |
| Chat message to the manager's list | 0.8 s |
| Practice office opens in | 1.3 to 1.9 s |
| Answer time with one person, and with six at once | Median about 0.3 s in both cases |

Two earlier runs of the attack script stopped before the end. One was a broken connection. In the other, the change of role failed once and we did not find out why. It did not happen again.

While the script sent 110 requests at once, other visitors' pages took more than 8 seconds. The public site uses free plans with few database connections. A private server is not limited in this way.

## Automated tests

**235 of 235 pass**, on a real Postgres engine with its row-level security. The dependency check reports no known weakness. In a load test on the Mac, 100 counsellors at once had a median answer time of 6 ms, and 95 of 100 answers came within 17 ms.

## Independent review

A separate AI reviewer, which had not built this version, looked at roles, use by many people, connections and security. It reported 12 faults and proved ten of them by running code. All 12 are fixed, and tests now cover 11 of them. The most serious:

| Fault | Now |
|---|---|
| If a student moved while a message was on its way, the message went out but the record said that nothing had happened | The provider's answer is saved first, on its own |
| Making a Microsoft Teams meeting always failed | It works against Microsoft's documented format |
| A provider's error text could show a full phone number | Every provider text passes the contact filter |
| A signed WhatsApp report was accepted for any institution | Only for its own number and its own institution |
| A Team Lead kept a private help note after the student had left the team | The notice disappears together with the right to see the student |

The reviewer did not check the fixes a second time. The tests did.

## Work before and after

`npm run check:effort` counts clicks and keys. These changes did not make any job longer.

| Job | First version | Now |
|---|---|---|
| Answer a question that has an approved answer | 3 clicks | 2 clicks |
| Record a call from a short typed note | 5 clicks, 164 keys | 3 clicks, 68 keys |
| Record a call nobody answered | 4 clicks, 43 keys | 1 click |
| Add a walk-in with a question | 4 clicks, 104 keys | 2 clicks, 72 keys |
| Move a student when a counsellor asks for help | Not possible on screen | 2 clicks |

These are the steps the software asks for, counted by a script. They are not a measurement of how fast a trained team works, and we make no claim about that.

## Still open

- **No real provider has been used.** WhatsApp, email, calls, SMS and video were tested against the providers' documented formats, with invented answers. [Connecting real channels](CONNECT.md) lists what each one needs.
- The ten accounts on the public site need a first sign-in.
- Eight invented notes show that the chosen model is suitable. They do not prove an accuracy.
- No counsellor from a real institution has used EduCRM yet.
- No outside security company has tested it.

## Pictures from the public site

| | |
|---|---|
| ![A counsellor's day](screens/02-day.png) A counsellor's day | ![One student](screens/03-student.png) One student: conversation, next step, brief |
| ![Team Lead](screens/18-team-lead.png) Team Lead | ![Manager](screens/08-manager.png) Manager |
| ![Automations](screens/09-automations.png) Automations | ![Channels](screens/11-channels.png) Channels, simulated in the practice office |
