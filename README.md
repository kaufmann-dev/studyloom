# Studyloom

[Features](#features) · [Study tool options](#study-tool-options) · [Run locally](#run-locally) ·
[Authentication Setup](#authentication-setup) · [Claude Connection](#claude-connection) ·
[Coolify Deployment](#coolify-deployment) · [Data and backups](#data-and-backups) ·
[Verification](#verification) · [Agent instructions][agents]

[agents]: AGENTS.md

Studyloom is a private single-user study workspace. It turns lecture scripts, recordings and web pages into cited chats, quizzes, lessons, audio summaries and spoken study sessions, next to tasks, a calendar and a file Library.

## Features

| Area               | What you can do                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Home               | See open tasks, upcoming events, and pinned projects and Library items.                                                                                                                                                                                                                                                                                                                             |
| Sources            | Upload files, paste text, add web pages or record from a mic or browser tab. Reads PDFs, Office files and spreadsheets page by page (with OCR, tables, formulas, figures and sorted exercise sets), and transcribes audio/video with speaker labels.                                                                                                                                                |
| Processing         | Switch off **Process immediately** to store sources without using Claude until you start them. Processing that hits a Claude usage limit pauses and resumes at the first unfinished block.                                                                                                                                                                                                          |
| Chat and overviews | Ask questions across the selected sources and get answers and overviews that cite them.                                                                                                                                                                                                                                                                                                             |
| Quizzes            | Answer closed (dropdowns, toggles, text, DE/EN numbers) or free-text questions one at a time with instant checking, **Explain answer** worked solutions, and per-part retries. **Practice all** repeats missed questions in random rounds until all are right; the **Answer sheet** supports search and manual editing, and **Create similar quiz** builds a fresh mock exam on the same structure. |
| Lessons            | Learn slide by slide with inline questions, **Explain answer** worked solutions, and optional voice that explains mistakes and written feedback. Spoken sentences highlight for tap-to-play read-along, and your place and answers are saved.                                                                                                                                                       |
| Audio summaries    | Listen to a narration or a tutor-and-learner dialogue with pauses to think, as one MP3 with a chapter list. Read along as you listen: the spoken sentence is highlighted and the text follows it; tap a sentence to jump there.                                                                                                                                                                     |
| Study sessions     | Talk with a voice tutor that explains, asks a question, listens until you press **I'm done** (or Space) and responds. The caption highlights the sentence being spoken. Each sitting covers one chapter or part and can be resumed.                                                                                                                                                                 |
| Tasks              | Track deadlines with visual urgency (red: overdue/today, amber: within three days) and sort by deadline or **Newest** (Moodle opening date first).                                                                                                                                                                                                                                                  |
| Calendar           | Plan events in month, week and agenda views, with repeats and single-occurrence changes. Show your Moodle calendar, subscribe from a phone, and import or export `.ics` files.                                                                                                                                                                                                                      |
| Library            | Keep files, web links, contacts and notes in nested folders, outside Claude processing. Contacts marked as lecturers can be assigned to projects.                                                                                                                                                                                                                                                   |

Every quiz, lesson, audio summary and study session follows the chapters of your sources, or groups the content by topic where they have none; a quiz modeled on another keeps that quiz's chapters and parts. Within a chapter, sections are ordered for understanding, and a chapter far larger than the others is divided into parts.

Good to know:

- Text generation and source processing use your Claude subscription. Transcription and voices use ElevenLabs credits, and generated illustrations use the Gemini API.
- **Resume creation** under **Interrupted jobs** continues from the saved outline, sections, script or clips, so nothing is paid for twice.
- Recording needs HTTPS outside localhost. Use headphones for study sessions so the tutor's voice stays out of your microphone.
- Web pages that need a sign-in or build their text with JavaScript come back partly readable or unreadable, and say so in the source's notes.
- Moodle calendar: paste the address from Moodle (**Calendar → Import or export calendars → Export calendar → Get calendar URL**) into **Settings → Moodle calendar**. It syncs on connecting, every 30 minutes and on **Sync now**. The address works like a password.
- Phone calendar: **Settings → Calendar feed** creates a secret address with your events and open tasks, Moodle ones included. Subscribe to it instead of Moodle's own address, or Moodle items show twice.

## Study tool options

| Option                        | Applies to                                           | Effect                                                                                                                                                         |
| ----------------------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Model                         | All                                                  | A model from Claude Code's live list; Default is Claude Code's recommendation for your plan.                                                                   |
| Questions                     | Quizzes, lessons                                     | Source exercises + new questions (all exercises at Comprehensive), new only, or for quizzes: source exercises only (exam practice) or modeled on another quiz. |
| Base quiz                     | Quizzes modeled on another                           | The quiz whose chapters, parts and question kinds a modeled quiz follows.                                                                                      |
| Questions per base question   | Quizzes modeled on another                           | 1, 2 or 3 new variants generated for each base quiz question.                                                                                                  |
| Exercise sets                 | Quizzes, lessons                                     | Source exercise sets to draw from (all by default); shown when questions use source exercises.                                                                 |
| Coverage                      | All but overviews, exam practice and modeled quizzes | Light (core ideas), Standard (major topics) or Comprehensive (every concept, formula and exercise); size scales with sources.                                  |
| Question types                | Quizzes, lessons                                     | Any mix of multiple choice, embedded answers and written answers (source exercises and modeled quizzes keep their own formats).                                |
| Use figures from your sources | Quizzes, lessons                                     | Off omits source figures. Lessons show only figures that are clear and support the slide.                                                                      |
| Voice                         | Lessons                                              | Off, on demand when first played, or pre-generated in advance.                                                                                                 |
| Generate illustrations        | Lessons                                              | Generates slide images where helpful instead of source figures, diagrams or text; requires `GEMINI_API_KEY`.                                                   |
| Style                         | Audio summaries                                      | One narrator, or a tutor and a learner.                                                                                                                        |
| Voices, speech model          | Audio summaries, study sessions, voiced lessons      | Picked from your ElevenLabs account; models show their relative credit cost.                                                                                   |

A study tool's page lists the options it was made with and lets you rename or delete it.

## Run locally

Requires Node **26.x**, pnpm **12.30.1** and PostgreSQL. Locally, use the database `studyloom` in the Podman container `studyloom-postgres` on port 5440.

```bash
pnpm install
cp .env.example .env   # set DATABASE_URL and the sign-in variables
pnpm db:migrate
pnpm dev
```

`pnpm dev` serves the interface and the HTTP endpoints only. Recording, study session sockets and job workers run in the full server (`pnpm build`, then `pnpm start`). Running processing jobs needs the native tools that `railpack.json` installs in the deployment image; checks, tests and builds do not.

| Command                                    | Use                                                                                                  |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| `pnpm check`                               | Svelte and TypeScript checks                                                                         |
| `pnpm test`                                | Server tests; the database suites run only with `TEST_DATABASE_URL` set                              |
| `pnpm test:components`                     | Browser component tests                                                                              |
| `pnpm build`                               | Builds the SvelteKit app and the runtime bundle                                                      |
| `pnpm start`                               | Runs the full server (`server.mjs`)                                                                  |
| `pnpm db:generate`, then `pnpm db:migrate` | After schema changes; migrations are committed under `drizzle/`. Never use `db:push` for deployment. |
| `pnpm tools:check`                         | Checks the native processing tools where processing runs                                             |

## Authentication Setup

Pocket ID admits users to one shared private workspace. Configure its access policy for your account only. The app uses Authorization Code with S256 PKCE and `client_secret_post`, then stores an opaque server-side session. Sessions expire after 24 hours idle or seven days total; passive polling and automatic recording traffic do not extend idle time. Signing out also signs out of the provider through RP-Initiated Logout.

- Public Client: **Off**
- Callback URL: `/auth/callback`
- Logout Callback URL: `/auth/logout/callback`
- Required authentication variables: `ORIGIN`, `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`; see the deployment environment below.

The public sign-in page links to the configured Imprint and Privacy pages.

## Claude Connection

Studyloom runs Claude through the Claude Agent SDK, which ships its own Claude Code binary. Run `claude setup-token` on any computer with a Claude Pro, Max or Ultra plan, approve it in the browser and set the printed token as `CLAUDE_CODE_OAUTH_TOKEN`. The token lasts a year; **Settings** shows whether it is set and which models are offered.

Models are Claude Code's aliases (`default`, `opus`, `sonnet`, `haiku`, …), so new Claude releases arrive by updating `@anthropic-ai/claude-agent-sdk`.

## Coolify Deployment

- Build Pack: **Railpack**
- Base Directory: `/`
- Domain: `https://<your-domain>`
- Persistent storage mount: `/data`, writable by the application process.
- PostgreSQL: provision a dedicated production database and set `DATABASE_URL`.
- The server applies pending Drizzle migrations on startup before serving traffic, so a fresh database or a fast restart cannot crash on missing tables. The optional Post-Deployment Command `pnpm db:migrate` (executed via `sh -c`) remains as a fallback.
- Keep one replica. Enable WebSocket forwarding and allow at least 10 MiB request bodies in any additional proxy.

`railpack.json` installs FFmpeg, LibreOffice, Poppler, Tesseract (English/German), Python/Pillow and fonts **inside the app image** as runtime Apt packages; the Claude Code binary comes with the npm package. Railpack selects Node and the pinned pnpm version from `package.json`.

Required environment variables:

- `DATABASE_URL`: production PostgreSQL connection string; runtime and deployment migration command.
- `ORIGIN`: `https://<your-domain>`; build time (embedded as SvelteKit's `paths.origin` for CSRF checks) and runtime.
- `OIDC_ISSUER`: Pocket ID issuer URL; runtime.
- `OIDC_CLIENT_ID`: confidential client ID; runtime.
- `OIDC_CLIENT_SECRET`: confidential client secret; runtime secret.
- `CLAUDE_CODE_OAUTH_TOKEN`: Claude subscription token from `claude setup-token`; runtime secret.
- `ELEVENLABS_API_KEY`: ElevenLabs API key with speech-to-text, text-to-speech and voice read access; transcription, audio summaries, study sessions and lesson voices; runtime secret.
- `DATA_DIR`: set `/data` to use the persistent volume (code default: `.data`).

Optional environment variables:

- `GEMINI_API_KEY`: Google Gemini API key; generated illustrations for lesson slides (Nano Banana 3). Without it lessons use the figures of your sources and text slides; runtime secret.
- `MAX_UPLOAD_BYTES`: maximum source size; default `2147483648`.
- `HOST`: bind address; default `0.0.0.0`.
- `PORT`: supplied by Coolify; standalone default `3000`.
- `BODY_SIZE_LIMIT`: Node adapter HTTP body limit; default `10M`.

Application secrets are not needed during the build. Complete the Pocket ID client settings after deploying. No privileged container or host container socket is used.

## Data and backups

- `DATA_DIR` holds source originals and figures (`materials/`), Library files (`library/`) and the images, clips and audio of study tools (`outputs/`, `audio/`). Everything else lives in PostgreSQL.
- Back up PostgreSQL **and** the persistent data volume together.

## Verification

After deployment, check with your configured services:

- Pocket ID sign-in and sign-out, and a calendar feed subscription from a phone.
- Microphone and tab recording, pause and resume, and recovery after an interrupted recording.
- One representative upload, one web page, and a document with figures, formulas and exercises.
- A cited overview, a quiz with grading, and a lesson at Comprehensive coverage (with voice and a generated illustration).
- An audio summary and a short study session with headphones (long pauses, **I'm done**, a follow-up, Space to skip, closing the tab and resuming).
- Connecting the Moodle calendar.
