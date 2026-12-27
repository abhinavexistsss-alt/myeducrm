# What was wrong, and what changed

27 December 2026. The first version was used and read from five points of view. Counts of clicks and keys were taken on the live site before any change. "Now" was measured with `npm run check:effort` on the new screens, in a practice office with 48 invented students.

## Findings

| Severity | Who feels it | Evidence in the first version | What changed |
|---|---|---|---|
| High | Every counsellor | Recording a finished call took 5 clicks and 164 keys, because the summary, the details and the follow-up were typed by hand. | A call, a spoken note or a rough line is turned into a summary, details, questions and a follow-up. The counsellor approves it. |
| High | Counsellor taking over a student | The whole conversation had to be read (149 words for one student) to learn what was promised. | A brief of a few lines. Each line opens the message it came from. Guesses are marked "Our guess". |
| High | Manager | Late or overloaded students were shown as numbers. They could not be moved from the screen. | Six or fewer decisions, each with a reason and one button: write the answer, move the students, plan the check-ins. |
| High | Counsellor | No help with what to say or do next. The screen listed facts and left the thinking to the person. | Each student has one next step, the reason for it, and a message ready to send. The rules behind it are fixed and can be read in [server/next.ts](../server/next.ts). |
| High | First-time user | No guidance. Words such as "open loop" were not explained. | A walk-through on practice students, help on every important control by hover, keyboard or tap, and plain words on screen. |
| Medium | Manager | Allocation and duplicate matching worked, but nobody could see or switch them off. | An Automations page with the rules, now 16, in "When, then" form and a record of what each one did. |
| Medium | Counsellor | A call nobody answered took 4 clicks and 43 keys. | One click. The next try is planned at the student's best time. |
| Medium | Everyone | Eleven pages, some with the same facts in different places. | A day page, a student page and a students page for counsellors. Managers have five places. Setup is in one menu. |
| Medium | Security reviewer | The copilot saw one note only, so it could not answer questions about a student. | It can now read one student's record, and only if the person asking may open that student. Contacts are removed first. |
| Low | Everyone | Looked like a standard admin panel. | New design system. See [DESIGN.md](../DESIGN.md). |

## Effort, before and after

| Job | Before | Now |
|---|---|---|
| Answer a question that has an approved answer | 3 clicks | 2 clicks |
| Record a finished call, with summary, details and follow-up | 5 clicks, 164 keys | 2 clicks, no typing, when there is a recording or transcript. From a short typed note: 3 clicks, 68 keys |
| Record a call nobody answered and plan the next try | 4 clicks, 43 keys | 1 click |
| Add a walk-in who asks a question | 4 clicks, 104 keys | 2 clicks, 72 keys |
| Know where to start with somebody else's student | 149 words to read | 17 words for the next step, 77 with the full brief |
| Plan check-ins for every student stuck at a step | Open each student in turn | 5 clicks for the whole group |
| Move a student when a counsellor asks for help | Not possible on screen | 2 clicks |

The demo has no telephone line, so its call transcript is invented. In real use the words come from a recording, dictation or a typed note. One person using a prepared script made these counts. They show the steps the software asks for, not how fast a trained team works.

We aimed for ten times less typing where that made sense. Recording a call reached it. Answering a question and adding a walk-in did not: the first was already short, and a new person's name and number still have to be typed.

## What the independent review found

A separate AI reviewer with no part in the build attacked it twice. The first round found 17 problems and the second found 13, mostly in the first fixes. The ones that mattered most:

| Found | Now |
|---|---|
| A student wrote that the director had waived the fee, and the model repeated it as fact | Only an approved answer or the college's own words can support such a claim. Everything else is marked "not a decision by the college" |
| Late work could be moved to 2099 and disappear | Eight days at most while somebody waits. The lead sees promises that are moved again and again, or closed without contact |
| The contact filter hid ordinary text, such as "2026-27" and "kaveri.edu" | Fees, dates, marks and websites stay. If something would be hidden, the writer sees it before sending |
| A quick question could be answered about the wrong student | It waits for the name, and every answer says who it is about |
| Typed words could be lost, or sent twice | My day and the student's page share the unsent reply |

## The second correction, the same day

The next reading asked whether an institution could really work with it. It could not yet.

| Severity | What was wrong | What changed |
|---|---|---|
| High | One demo person played every role | Separate accounts and one table of 23 permissions, used by every route. Only the practice office can switch roles |
| High | A number on a card and the list behind it could differ | Both come from the same group in [server/roster.ts](../server/roster.ts). A test compares them |
| High | Two people could overwrite each other's change | Every change names the version it was based on. An outdated one is refused, with who changed what |
| High | Text prepared by fixed rules could be taken for AI | A real institution needs a tested local model before it opens. Rules are labelled as rules |
| High | Channels looked ready but had no real connection | WATI, Meta, Gmail, Exotel and Teams are built. The page says "Not configured" until an account is connected and tested |
| Medium | An institution could not set itself up | Ten steps, each with the reason and what happens next |
| Medium | A failed message ended in a short notice | The reason and the next step stay on the record, and the counsellor gets a task |

[Test results](EVIDENCE.md) has the measurements.

## What other systems taught us

| Seen in | Decision here |
|---|---|
| [HubSpot](https://knowledge.hubspot.com/prospecting/review-sales-activity-in-the-sales-workspace) lists guided actions and lets you see the rule behind each | Every next step says why |
| [Pipedrive](https://support.pipedrive.com/en/article/the-rotting-feature) marks deals that sit too long | Students who go quiet come back with a check-in ready |
| [Dynamics 365](https://learn.microsoft.com/en-us/dynamics365/sales/prioritize-sales-pipeline-through-work-list) opens on a work list, not a dashboard | The day page is a list of people to help |
| [Salesforce](https://www.salesforce.com/sales/ai/) separates suggestions from automatic work | Rules run by themselves. Anything a model writes waits for approval |
| [Meritto](https://www.meritto.com/education-crm) shares enquiries by rule | The same, with the reason written on the record |
