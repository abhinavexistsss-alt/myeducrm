# Connecting real channels

A manager connects every service inside EduCRM: **Institution, Channels, Connect**. The page shows the steps with links, tries the details first and then seals them with AES-256. No page, log or answer shows them again, and **Disconnect** erases them. Never put one in a chat or a file in Git.

| Channel | Lowest-cost way | Cost | Time |
| --- | --- | --- | --- |
| Email | Your Gmail, Google Workspace, Zoho or Yahoo mailbox with an app password | Free | About 3 minutes |
| WhatsApp | Meta's own Cloud API with its test number | Free for up to 5 chosen people. Later Meta charges for templates | About 10 minutes |
| SMS | An office Android phone with the open-source app SMS Gateway | The SIM's own SMS price | About 5 minutes |
| Calls | Exotel. It rings the counsellor, then the student | Trial credit, then a plan and a price per minute | 15 minutes, plus Exotel's checks |
| Video | Jitsi Meet, a private room for each meeting | Free | Seconds |

The times are estimates. The server needs one setting for replies and invitations: `PUBLIC_URL`, its own web address.

The sections below also show the older way, with details in the server's settings. That way serves one institution on one server.

A channel moves through these states, and EduCRM shows only what it knows:

| State | What it means |
| --- | --- |
| Not configured | The server has no account details |
| Configured | Details are set, but nobody has checked them |
| Connected | The provider accepts the account |
| Test passed | One test you approved has arrived |
| Live | A manager switched it on for counsellors |
| Failed | The last check failed, and the reason is shown |
| Simulated | A practice or test institution, where nothing may leave EduCRM |

Practice and test institutions can never send for real. For a real test, set up a real institution: run `npm run setup-code` on the server and open `/setup`.

After **Connect**, press **Send one test**. It first shows the sender, the recipient and the exact content, and goes out only after a second yes. When a channel connected inside EduCRM passes its test, counsellors can use it at once. A manager can switch it off at any time.

## Email with an app password

1. Turn on [2-Step Verification](https://myaccount.google.com/signinoptions/twosv) for the Google account.
2. Open [App passwords](https://myaccount.google.com/apppasswords), type EduCRM and press Create.
3. Copy the 16 letters into EduCRM with the email address.

EduCRM looks at new mail about once a minute while it is in use or while the AI computer runs. It opens only mail from a known student and returned messages. A manager can also let new senders become students, for a mailbox that is used only for admissions. Some work and school accounts block app passwords.

## WhatsApp through Meta

1. In [Meta for Developers](https://developers.facebook.com/apps/), create an app for WhatsApp.
2. Copy the phone number ID, the access token and the app secret into EduCRM.
3. Under API setup, add each test recipient.
4. Under Configuration, paste the webhook address and verify token that EduCRM shows, and switch on `messages`.

The first test uses Meta's fixed `hello_world` text. A free-text message works for 24 hours after the student writes. Outside that, WhatsApp needs an approved template with two fields.

## SMS through an office Android phone

Install [SMS Gateway](https://sms-gate.app/) on an Android phone with a SIM, switch on Cloud server, and type its username and password in EduCRM. Messages pass through that project's free cloud service. EduCRM keeps replies from known students only. This suits single messages to people who asked. Large or advertising sends in India need a registered (DLT) sender.

## Video through Jitsi

Press Connect. The public service meet.jit.si asks the host to sign in first. EduCRM sends the student the room link by email or WhatsApp.

## Where students come from

The Channels page gives one secret address for website forms, Google Forms, adverts, portals and tools such as Zapier or Make, with text to paste. It also brings in a CSV file or pasted cells, 25 rows at a time. Both join the same person and share new students out. Nothing goes out: there is no export.

## Gmail with Google sign-in

You can try this on your own computer first, with `http://localhost:8787` as the address.

1. Open [console.cloud.google.com](https://console.cloud.google.com) and create a project.
2. Under **APIs & Services, Library**, find **Gmail API** and enable it.
3. Open **OAuth consent screen**. Choose **Internal** if the mailbox belongs to your Google Workspace. Otherwise choose **External** and add the mailbox as a test user.
4. Under **Data access**, add the scopes `gmail.send` and `gmail.readonly`.
5. Under **Clients**, create an OAuth client of the type **Web application**. Add this redirect address: `<PUBLIC_URL>/api/oauth/google`
6. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `PUBLIC_URL`, and restart.
7. In EduCRM, press **Connect Gmail** and sign in with the mailbox. Keep both permissions ticked.

With **External** in testing, Google ends the connection after seven days. An Internal app does not have this limit. A public External app needs Google's own review, because reading mail is a restricted permission.

Gmail reports only that it accepted a message. It never reports delivery, so EduCRM shows "Accepted". Replies and bounce messages are read from the inbox, and only mail from known students is kept.

## WhatsApp through WATI

1. In WATI, open **API Docs**. Copy the API endpoint into `WATI_API_HOST` and the access token into `WATI_API_TOKEN`.
2. Set `PUBLIC_URL` and restart. WATI must be able to reach this address, so localhost does not work for replies.
3. In EduCRM, enter the name of an approved template and its two fields.
4. Copy the webhook address from the channel's card. In WATI, add it under **Webhooks** for received messages and for sent, delivered, read and failed updates. Treat the address like a password.

A template is needed when a student has not written in the last 24 hours. This is a rule of WhatsApp.

## Calls through Exotel

1. In Exotel, open **API settings**. Set `EXOTEL_ACCOUNT_SID`, `EXOTEL_API_KEY` and `EXOTEL_API_TOKEN`.
2. Set `EXOTEL_CALLER_ID` to your virtual number, and `PUBLIC_URL` for the reports.
3. Give each counsellor a work phone under **People**. Exotel rings the counsellor first, then the student. Neither sees the other's number.

Calls cost money. The test shows this before it dials.

## SMS through Exotel

Indian rules (DLT) require a registered company, sender name and template. Set `EXOTEL_SMS_SENDER`, `EXOTEL_DLT_ENTITY_ID` and `EXOTEL_DLT_TEMPLATE_ID` as well as the three values above.

## Video through Microsoft Teams

1. In Microsoft Entra, register an app and create a client secret.
2. Give it the application permission `OnlineMeetings.ReadWrite.All`, with admin consent.
3. In Teams PowerShell, allow the app to act for one organiser with an application access policy.
4. Set `TEAMS_TENANT_ID`, `TEAMS_CLIENT_ID`, `TEAMS_CLIENT_SECRET` and `TEAMS_ORGANISER_ID`, which is the organiser's object id.

## Your application form

The Channels page shows an address and a signing key. Your website sends JSON with a unique `id`, an `event` (`started` or `submitted`) and the student's `phone` or `email`. It adds the header `x-educrm-signature: t=<unix seconds>,v1=<HMAC-SHA256 of "t.body" in hex>`. EduCRM refuses a wrong signature, an old request and a repeated one.

## The office AI computer

Install [Ollama](https://ollama.com/download) on one office computer with 16 GB of memory. In EduCRM, open Institution, Local AI, and press **Get a code**. Run the command it shows on that computer, and keep it running. The computer calls EduCRM, so no port is opened and Ollama stays unreachable from outside.
