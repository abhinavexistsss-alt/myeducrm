# Third-party software

EduCRM's own code was written for this hackathon with AI coding help. No code was copied from another product. These direct packages keep their own licences.

| Package | Used for | Licence |
|---|---|---|
| hono, @hono/node-server | Web server | MIT |
| pg | Postgres connection | MIT |
| @electric-sql/pglite | Embedded Postgres for trials and tests | Apache-2.0 |
| zod | Checking input | MIT |
| nodemailer | Sending email (SMTP) | MIT-0 |
| imapflow | Reading replies (IMAP) | MIT |
| react, react-dom | Interface | MIT |
| lucide-react | Icons | ISC |
| @fontsource-variable/geist | Geist typeface by Vercel and Basement.studio | OFL-1.1 |
| @fontsource-variable/doto | Doto typeface by Óliver Lalan | OFL-1.1 |
| @huggingface/transformers, onnxruntime-web | Speech to text in the browser | Apache-2.0, MIT |

Development only: vite, vitest, typescript, tsx, esbuild, playwright (MIT or Apache-2.0).

Loaded only when somebody uses dictation: Whisper base, by OpenAI, converted by onnx-community (Apache-2.0).

Needed by a real institution and not included: Ollama (MIT) and a model, by default Qwen 3.5 4B (Apache-2.0).

Services a manager may connect, not included: SMS Gateway for Android (Apache-2.0, with its own free cloud service) and Jitsi Meet (Apache-2.0).
