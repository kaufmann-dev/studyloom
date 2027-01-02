# Repository Instructions

## Build and Verification

Derive final commands from `package.json`, `pnpm-workspace.yaml`, and `drizzle.config.*`. Use these defaults:

```bash
pnpm install
pnpm dev                     # Local development
pnpm check                   # Run before finishing Svelte/TS changes
pnpm build                   # Run before finishing deployment/routing/server changes
pnpm test                    # If defined in package.json
pnpm exec vitest run         # If Vitest is configured without a test script
pnpm drizzle-kit generate    # Generate schema migrations
pnpm drizzle-kit migrate     # Execute migrations
```

- Always generate and run migrations through Drizzle Kit. Keep schema files and migrations aligned with the project config.

## Tooling

- **Svelte MCP**: Use before writing, reviewing, or refactoring Svelte or SvelteKit code.
  - Call `list-sections` to identify relevant documentation.
  - Fetch all relevant sections with `get-documentation`.
  - After writing Svelte code, run `svelte-autofixer` until it reports no issues or suggestions.
  - Generate a playground link only after the user asks for one, and only when the code was not written into the project.
- **Svelte file-editor**: Use this subagent for Svelte component/module work if available.

## Technology Stack

- **Framework**: SvelteKit with `@sveltejs/adapter-node`
- **UI**: Tailwind CSS and `shadcn-svelte`
- **Icons**: `@lucide/svelte`
- **Theme**: `mode-watcher`
- **Database**: Drizzle with PostgreSQL
- **Auth**: Pocket ID OIDC with `openid-client`; one shared private workspace
- **Forms**: Superforms and Zod
- **Testing**: Vitest

Do not use frameworks or libraries just because they are installed. Keep optional infrastructure out of the project until its feature is being implemented.

## Svelte Implementation Patterns

Always treat this as a Svelte 5 project. Use runes, snippets, and fine-grained reactivity.

### Core State and Props

- Use `$props()` for component inputs. Always treat props as changeable.
- Use `$state` only for values that must update the template, a derived value, or an effect.
- Use `$state.raw` for large objects, API responses, or arrays that are reassigned entirely without deep mutation tracking.
- Use `$derived` for computed state, including values derived from props.
- Use `$derived.by` only when computation requires a multi-line function.

### Reactivity and Effects ($effect)

Never use `$effect` unless absolutely necessary (e.g., syncing with external non-Svelte libraries). Using `$effect` is almost always a sign the code should be refactored.

**❌ Wrong: `$effect` for computed state**

```svelte
let rowsPerPageValue = $state(String(data.query.rows));
$effect(() => {
  rowsPerPageValue = String(data.query.rows);
});
```

**✅ Right: Use `$derived`**

```svelte
let rowsPerPageValue = $derived(String(data.query.rows));
```

**❌ Wrong: `$effect` to react to state changes**

```svelte
let currentPage = $state(data.query.page);
$effect(() => {
  navUpdate({ page: currentPage });
});
<Select bind:value={currentPage} />
```

**✅ Right: React to events at the boundary**

```svelte
let currentPage = $state(data.query.page);
<Select bind:value={currentPage} onValueChange={(value) => navUpdate({ page: value })} />
```

**❌ Wrong: `$effect` for type conversion with `bind:`**

```svelte
let query = $state({ rowsPerPage: 10 });
let rowsPerPageValue = $state(String(query.rowsPerPage));
$effect(() => {
  const n = Number.parseInt(rowsPerPageValue, 10);
  if (!Number.isFinite(n) || n === query.rowsPerPage) return;
  query.rowsPerPage = n;
});
<Select bind:value={rowsPerPageValue} />
```

**✅ Right: Use getter/setter bindings**

```svelte
let query = $state({ rowsPerPage: 10 });
<Select
  bind:value={
    () => query.rowsPerPage.toString(),
    (value) => { query.rowsPerPage = Number.parseInt(value, 10); }
  }
/>
```

**Valid `$effect` Escape Hatch:**
When an effect must write state, track the external source and keep reads of the written target out of the dependency set using `untrack`:

```svelte
import { untrack } from "svelte";

let source = $state(0);
let target = $state(0);

$effect(() => {
  const next = source + 1;
  untrack(() => { target = next; });
});
```

Always write effects as browser-only by nature. For global event listeners, use `<svelte:window>` or `<svelte:document>` rather than `onMount` or an effect.

Use `createSubscriber` from `svelte/reactivity` to observe external sources. Use `$inspect.trace(label)` as the first line of a reactive block to debug update triggers.

If an effect genuinely needs explicit dependency control and the project uses `runed`, consider `watch`. Do not add `runed` only to avoid a small refactor.

### Component Architecture & Styling

Use modern Svelte replacements over legacy features:

- Use snippets and `{@render ...}` for reusable markup and component children.
- Use `<DynamicComponent>` for dynamic component rendering.
- Use `import Self from "./ThisComponent.svelte"` and `<Self>` for recursive rendering.
- Use classes with `$state` fields for shared reactive logic when it fits better than stores.
- Use `{@attach ...}` for new attachment code.
- Use `clsx`-style arrays and objects in `class` attributes for conditional classes.
- Use `onclick={...}` and other `on...` attributes for event listeners.
- Use keyed `{#each}` blocks with stable object identifiers. Never use the index as a key. Avoid destructuring if mutating the item.
- Use CSS custom properties for parent-to-child styling boundaries.
- Use `createContext` for typed context instead of unscoped shared module state when state must be per request or per tree.
- Enable `compilerOptions.experimental.async` in the `sveltekit()` plugin options in `vite.config.ts` to use `await` expressions and `hydratable` (requires Svelte >= 5.36).

### Legacy Features to Avoid in New Code

Avoid these legacy Svelte features in new or refactored code:

- `export let`, `$$props`, `$$restProps`
- `$: ` reactive blocks or assignments
- `<slot>`, `$$slots`, `<svelte:fragment>`
- `<svelte:component>` and `<svelte:self>`
- `use:action`
- `class:` directives
- `on:` event attributes (e.g., `on:click`)

## UI and Styling

- **shadcn-svelte**: All components are already pre-installed in `src/lib/components/ui/`. **Never run the CLI to install components, and never delete unused shadcn components during codebase cleanup.**
  - Never import components from a package named `shadcn-svelte`.
  - Import them only from local `#lib/components/ui/...` paths (SvelteKit 3 subpath imports, with explicit `.js`/`.svelte` extensions).
  - Use local component source as the final source of truth once a component has been copied into the project.
  - Customize with Tailwind classes using `class` and the local `cn()` helper.
- Available shadcn-svelte components: `accordion alert alert-dialog aspect-ratio avatar badge breadcrumb button calendar card carousel chart checkbox collapsible combobox command context-menu data-table date-picker dialog drawer dropdown-menu form hover-card input input-otp label menubar navigation-menu pagination popover progress radio-group range-calendar resizable scroll-area select separator sheet sidebar skeleton slider sonner switch table tabs textarea toggle toggle-group tooltip`
- The interface uses the `design-system` skill. `src/routes/theme.css` and `src/routes/theme.tailwind.css` are copies from it: never edit them here. The accent is `data-accent` on `<html>`, in `src/app.html`. Do not define other accents. Colors only this app needs live in `src/routes/layout.css`, for both themes.
- **Icons**: Always use `@lucide/svelte` (e.g., `<Search class="size-4" />`).
- **Theming**: Use `setMode("light" | "dark" | "system")` or `toggleMode` from `mode-watcher` for controls. Add `ModeWatcher` once in the root layout:
  ```svelte
  <script lang="ts">
  	import { ModeWatcher } from 'mode-watcher';
  	let { children } = $props();
  </script>

  <ModeWatcher />
  {@render children()}
  ```
- The iPhone Home Screen app needs `scope: "/"` in `static/manifest.webmanifest` (else Safari's bars
  appear on other pages), and `#status-bar-color` without the `black-translucent` status bar style (else
  iOS blurs the top). Its PNG icons use the dark theme's logo color, because iOS also puts it on black.

## Backend and Services

- **Authentication**: Use `src/lib/server/auth.ts` and `openid-client`. Pocket ID's access policy is the sole admission control. Use S256 PKCE, `client_secret_post`, opaque hashed server sessions, a fixed end 30 days after sign-in, and RP-Initiated Logout. Never introduce local passwords, refresh-token sessions, identity allowlists or a development auth bypass.
- **Forms**: Always use Superforms with Zod. Follow the chain: `zod schema -> superforms -> formsnap -> shadcn-svelte form components`. Use `Form.Field`, `Form.Control`, and shadcn error components rather than ad hoc markup.
- **Form schemas**: Never transform text, for example with `.trim()`, in a schema that a Superforms client validator uses. The result is written back on every keystroke, so a space between words cannot be typed. Use `nonBlank` from `src/lib/domain.ts` and trim on the server.
- **Failures**: When a provider, command or Claude run fails, include its own message (bounded, without secrets or private paths) in the error or job. A generic guess such as "check the API key" has repeatedly hidden the real cause.

## Local Database and Deployment

- **Database**: Use the project's own Podman PostgreSQL container `studyloom-postgres` (port 5440, database `studyloom`) for local development. Treat production database provisioning as separate infrastructure.
- **Debugging**: Keep deployment fixes scoped to the exact failing layer. Identify the failing command first in Coolify or Railpack before fixing it.

For Coolify and Railpack:

- If `pnpm-workspace.yaml` exists in a single-package app, keep a non-empty `packages` list with `.` included.
- Use `engines.node` to pin compatible Node behavior when dependencies require a minimum patch version. Railpack reads it as the runtime version; do not duplicate it in `railpack.json`.
- Read deployment environment variables from `process.env`. Load `.env` only after checking that the file exists.
- Let Railpack handle the install phase unless a project-specific reason requires otherwise.
- Prefer explicit deploy or runtime migration and seed steps when Coolify supports them.
- Keep build-time migration and seed scripts idempotent when they must run during image builds.

## Studyloom Architecture

- `src/lib/domain.ts` owns shared types and Zod schemas. Keep API contracts and UI aligned.
- `src/lib/server/api.ts` dispatches authenticated HTTP endpoints to the per-resource handlers in `src/lib/server/endpoints/`. Never return job payloads, source snapshots, credentials or private filesystem paths in API responses.
- The interface is English only; write UI strings inline.
- Model-written text (chat answers, summaries, extracted sources, slides, question bodies) renders through `renderMarkdown` in `src/lib/markdown.ts` (`Markdown.svelte`, `QuestionCard.svelte`; choice options of radio selects and multiselects through `renderInlineMarkdown` in `FieldInput.svelte`, while dropdown options stay plain text): marked with KaTeX for `$…$`/`$$…$$` (`src/lib/math.ts`, which follows Pandoc's dollar rules so a formula ends at its own closing `$`), DOMPurify, and Mermaid fences drawn by a lazily imported `mermaid` (`patches/mermaid@12.4.1.patch` wraps an HTML label whenever its text overflows, because Mermaid wraps only when the measured width equals `wrappingWidth` exactly, which fails at browser zoom; drop the patch once Mermaid fixes this upstream). The only images kept are stored ones: `asset:<uuid>` (a source figure; source chunks only) and `image:<id>` (an output's own copy), rewritten to `/api/assets/…/file` and `/api/outputs/…/images/…`. Never use `{@html}` on model text any other way, and never let rendered text load another address.
- Project pages: `src/routes/projects/[id]/+layout.svelte` keys `ProjectShell.svelte` by project; the shell provides `ProjectState` (`src/lib/project.svelte.ts`: the polled workspace, Claude models, the sources selected for chat and study tools, and the recorder, which keeps running between the project's pages). Pages: Sources (`SourcesTable`, `AddSources`), `sources/[materialId]` (`SourceViewer`: original beside extracted content), `study` (`OutputList`, `GenerateForm`), `outputs/[outputId]` (`OutputViewer`), `chat`, `schedule`. `GET /api/projects/:id` returns per-source counts and output summaries only; a whole output comes from `GET /api/outputs/:id`.
- Browser code calls the API through `api()` in `src/lib/ui.ts`; job polling, chunked uploads and pins live in `src/lib/polling.ts`, `src/lib/upload.ts` and `src/lib/pins.svelte.ts`. Reuse them instead of calling `fetch` in components.
- Tasks and calendar: dates and times are zone-less wall-clock values (`YYYY-MM-DD`, `HH:MM`). Urgency is computed only in the browser (`src/lib/tasks.ts`); so is the task order: `Tasks.order` (remembered in `localStorage`) switches open lists between `compareDue` and `compareNewest`, which puts the newest opening first, then tasks without one by deadline, then those not open yet, and never moves a date; repeat expansion and date maths live in `src/lib/calendar.ts`. Reuse the shared `Tasks` context (`src/lib/tasks.svelte.ts`, provided by the root layout) and the `Events` range store (`src/lib/calendar.svelte.ts`). Red is reserved for task urgency.
- iCalendar is written in `src/lib/server/ics.ts` and read in `src/lib/server/ics-import.ts`, without a calendar library. Only the feed (expanded occurrences in UTC, using the feed's time zone) and import (UTC or zoned times into wall-clock) convert between instants and wall-clock; the file export uses floating local times and repeat rules.
- Moodle calendar: `src/lib/server/moodle.ts` owns the sync (on connect, every 30 minutes from `src/server/runtime.ts`, and on demand), downloading through `fetchWebPage` and parsing with `parseIcs`. Events and tasks carry `source` (`custom` or `moodle`); Moodle entries without a duration become tasks. Keep both Moodle UIDs for availability windows. Pair unique feedback markers by exact title and course category, and unique quiz markers by course category and a shared quiz ID from a same-origin Moodle activity link. Include retained past openings. The closing task holds the checkbox and deadline. Moodle items are read-only (the event and task endpoints answer 409) except ticking a task off, which the sync never overwrites; they are left out of the file export and skipped by imports. The Moodle URL holds an authentication token: store it only in `moodle_calendar`, never return or log it (the API returns only its host).
- The only route without a browser session is `/feed/<token>/studyloom.ics` (the feed token alone authorises it; `/api/calendar/feed` is the only API response that returns it), allowed in `src/hooks.server.ts`.
- `src/server/runtime.ts` attaches the authenticated recording and study session WebSockets (`src/server/study-socket.ts`) and starts durable workers. `server.mjs` is the production entrypoint; Vite alone does not run recording sockets or workers.
- Web page sources: `addWebSource` in `src/lib/server/sources.ts` downloads the page with `src/lib/server/web-page.ts` and stores the HTML as the material's original (`sourceUrl` records the address), then queues the normal `ingest` job unless processing was put off. Only the server downloads, and only public addresses: the lookup is pinned and re-checked on every redirect. Never give Claude or its commands network fetching for this, and never loosen the address check.
- `src/lib/server/jobs.ts` runs the three job queues (`interactive`, `background`, and `speech` for lesson voicing) and handles ingestion, chat, overviews, quizzes, lessons, grading and recovery. Keep source snapshots (`Snapshot`: chunks with their `kind`, plus the source's figures) and only citations the snapshot bears out (`supportedCitations` in `src/lib/server/citations.ts`: a quote found in another chunk of the same source moves the citation there, a quote found nowhere is dropped and its locator kept, a citation with neither is dropped, and only an item left without any citation is rejected; quotes are compared after collapsing whitespace). Preserve idempotency when retrying jobs. `settleJobTarget` is the one place that says what a failed, cancelled or retried job does to its source or lesson or quiz answer. Interrupted jobs (`interruptedJobs` in `src/lib/domain.ts`) leave out paused, failed or cancelled jobs that a later job for the same source, conversation, attempt, answer or lesson voice replaced; `DELETE /api/jobs/:id` discards an interrupted review and its checkpoints, or dismisses another failed or cancelled job and removes its retry files (`JOBS_WITH_FILES`) unless an output took them over.
- Deferred processing: an upload or web page can be stored without extraction (status `stored`, "Not processed"). `POST /api/materials/:id/process` starts, retries or redoes extraction; it refuses while an active job's `payload.materialIds` contains the source. Reprocessing replaces chunks and assets only when the new result is saved, and a failed or cancelled reprocess restores the earlier status (`payload.previous`).
- Coverage: generated study tools take `coverage` (`light`, `standard`, `comprehensive`), never a length or a count, and nothing caps their size (the one exception is a quiz modeled on another, whose size follows its base quiz times `perBaseQuestion`): coverage decides what the outline's sections hold and how deep they go, and the size follows from the sources. Schema limits only reject garbage. `QUESTIONS_PER_SECTION` (`src/lib/server/outline.ts`) sets the questions a section asks besides its exercises; at `comprehensive` every sorted exercise of the chosen sets (the snapshot's `exercises`) must be asked when the sources' exercises are used (`questionSource` `both`), and in an exercises-only quiz at any coverage, which `repairOutline`, `exerciseOutline` and `askLeftOut` enforce.
- Output options: `outputs.options` holds only the choices stored nowhere else on the output (coverage, question types, `questionSource`, `sourceFigures`, `exerciseSets`, `baseQuizId`); style and voices stay in `audio`, `study` and `lesson`, and `lesson.voice.mode` follows later voice changes. `optionList` in `src/lib/study-tools.ts` is the one place that says which options a kind shows; store and add a new generation option there. `questionSource` says where the questions of a quiz or lesson come from: `both`, `new` or, for quizzes only, `sources` or `modeled` (`asksSourceExercises` in `src/lib/domain.ts` says which ask the sources' exercises). With `new` or `modeled`, or without `sourceFigures`, `studyMaterial` (`src/lib/server/outline.ts`) removes the exercises (with their solutions) or figures from the snapshot when the job is queued, and otherwise keeps only the exercises of the chosen `exerciseSets`, so prompts, checks, retries and grading follow from it. When questions use the sources' exercises and the sources have sets, the endpoint requires at least one set, all of them sets the sources have. A `sources` quiz is exam practice: its outline is built without Claude by `exerciseOutline` (a chapter per run of a source chapter, a part per set, a section per exercise), its batches ask those exercises and nothing else (`checkQuestions` drops any other question), and it stores no coverage or question types; the endpoint refuses it for other kinds and for sources without exercises. A `modeled` quiz is another mock exam after a base quiz of the project (`baseQuizId`; "Create similar quiz" on a quiz page opens the generate dialog, `GenerateDialog.svelte`, with that quiz and its sources selected): the endpoint freezes the base into the job (`quizBase` in `src/lib/server/quiz-model.ts`: its questions without `sourceExercise`, their `image:` pictures pointed back at the selected sources' figures or left out, the question bodies of quizzes already modeled on it by part title, and the title `<base title> (n)` numbered after those), and `createQuiz` writes `base.json`, outlines with `matchBase` (one Claude call naming the chunks that teach each base question's topic area, not only what it asks; `baseOutline` keeps the base's chapters and parts with a section per question whose area the sources teach, `baseQuestion` naming it) and gives each batch's `part.json` the base question of each section and what the earlier variants asked (`basePartData`), so every base question is followed by `perBaseQuestion` (1–3) clearly different questions on its topic area, built similarly and as hard, never the same question with other values (`baseTask`, all question styles, never a `sourceExercise`). It stores `questionSource`, `sourceFigures`, `baseQuizId` and `perBaseQuestion`, never coverage or question types; `optionList` names the base by its live title and links to it. `PATCH /api/outputs/:id` renames; `DELETE /api/outputs/:id` removes the output with its answers, attempts, runs, the jobs that made, graded or voiced it, and its `DATA_DIR/outputs` and `DATA_DIR/audio` folders, refused while one of those jobs is active; show `outputs.title`, never the title inside the quiz, lesson or plan.
- Questions: quizzes and lessons share `questionSchema` (Claude writes `questionDraftSchema`, which requires a citation, while a stored question, such as one written by hand, may have none; the rules a schema cannot express, `questionProblems`, are checked one question at a time): a Markdown `body` holding each answer field as `{{id}}` exactly once (in a sentence, a list or a table cell) and `fields` of type `select`, `multiselect`, `toggle`, `text`, `number` or `essay`. Matching, classification, yes/no matrices, true/false lists and calculation tables are all tables of fields. A question about a case or example states the figures it needs: questions check applying what was taught, never remembering an example's data. `src/lib/server/grading.ts` grades everything but `essay` without Claude (`parseNumber` reads German and English number formats); only essay fields go to the `grade` job (`gradeAnswer` with `gradeEssays`, one job per answer). Questions carry no points and every question counts the same: a grade's `score` is how right it is, from 0 to 1 (a question's is the mean of its fields'), the totals of a part, a quiz or a lesson are the mean over their questions with open ones counting as wrong, and the UI shows scores as percentages (`percent` in `src/lib/ui.ts`), never as points. Lesson and quiz answers share the `answers` table and `POST /api/outputs/:id/answers`; a quiz answer carries its `attemptId` (`answers.attempt_id`, null in lessons). `QuestionCard.svelte` replaces placeholders after sanitising and mounts `FieldInput.svelte` into them. It shows choice options in an order drawn anew for each card, lesson retry and quiz attempt (`shuffleOptions` in `src/lib/domain.ts`; options with the same text keep one order across a question's rows), so no generated text may refer to an option's letter or position. It badges every question as taken from the sources (`sourceExercise` set) or new, in primary or neutral, never red or `warning`. Every question has an `explanation` (`EXPLANATION_RULE` in `src/lib/server/outline.ts`; `checkQuestions` drops a question without one): a step-by-step worked solution in Markdown, shown only when the learner presses Explain answer. Explain answer only opens the explanation, before or after a check, and it is never voiced: before a check the question stays open, and an answer checked afterwards counts like any other. Each decision a learner can get wrong carries a plain-text note, `why`: every option of a radio `select` or `multiselect`, and every dropdown, `toggle`, `text` and `number` field (`checkQuestions` drops a generated question missing one; the other notes stay empty, and a question written by hand may leave any note empty). A note states what is true about the matter of its option, statement, row or blank and why, in words that make sense without the question or its options (never pointing at the option, opening with a verdict or mentioning the sources), because lessons say it aloud to a learner who may not be looking at the screen. `mistakeNotes` in `src/lib/domain.ts` picks the notes of an answer's mistakes (misjudged options via `misjudgedOptions`, other closed fields graded wrong) in body order: `FieldInput.svelte` shows option notes beside their options, `QuestionCard.svelte` lists the field notes, and lessons say the same notes. A new field type is one schema branch, one grader case and one input. Wrong answers use the `warning` token and icons, never red.
- Job progress: derive saved counts, the first missing unit and, for staged jobs, the last section of its batch from the same persistent records the worker uses on retry (`src/lib/server/job-checkpoints.ts`). Use `jobProgressLines` for user-facing progress across job and source views.
- Provider limits: a Claude usage limit or used-up ElevenLabs credits or Gemini quota is a `ProviderLimit` (`src/lib/server/config.ts`; ElevenLabs realtime `quota_exceeded` too), never retried. `api()` answers it with 429 and `{ message, limit }`, jobs store the provider in `jobs.limit_provider` beside `resets_at` (exposed only as `Job.limit`), and the study session socket sends `limit` with its error. The browser reads it with `limitOf` (`src/lib/ui.ts`) or `job.limit` and shows `LimitNotice.svelte` (wording and local reset time in `src/lib/provider-limits.ts`, never red) with what is kept and what to do. A lesson out of ElevenLabs credits voices nothing by itself and shows the narration as text until Play tries again.
- Staged generation: lessons, quizzes, audio summaries and study sessions are all made by `writeOutlined` (`src/lib/server/outline.ts`). Unless the caller brings its own outline (`outline`: `exerciseOutline` for exam practice, `matchBase` for a modeled quiz), Claude outlines chapters (the sources' own chapters where usable, otherwise topics, titled in ordinary capitalisation without the sources' numbering; material about the sources or how to study them, such as contents, study plans or study tips, gets no section, and overviews, cheat sheets or question catalogues repeating other sources get no chapter of their own), divides a chapter into parts only when it is far larger than a typical chapter, and fills each part with short sections ordered for understanding rather than along the sources' subchapters (with the chunks and exercises each covers). Claude then writes batches of consecutive sections of one part (`sectionBatches`: at most six sections and twelve exercises, never crossing a part), reading them from `part.json` (`batchData`, plus what the caller's `partData` adds), which holds the full text of every chunk its sections name and of each assigned exercise's chunks, solutions and context, so `sources.json` is read only for what it lacks (`PART_TEXT`). Finished stages are kept in `DATA_DIR/outputs/<jobId>/plan.json` (`outline` and `batches`; the job workspace is wiped on every run), so a retry pays for nothing twice; what can be mended is mended rather than rejected: `repairOutline` drops chunks the sources do not have and misassigned or doubled exercises, names an exercise given by a later chunk or its solution by its first chunk, and places exercises left out beside the chunks around them, and `checkQuestions` drops a broken question rather than its batch. Every Claude call that returns a result is made up to three times (`checked`): a rejected result, or one that does not fit its schema (`InvalidResult`), goes back with the reason, and a run that ended without a result (`ClaudeRunFailed`: a timeout, a step or length limit, another failure of the run) is made again; a usage limit, a refused login or billing problem, or a cancellation stops the job at once. Assigned exercises a batch left out are asked before the batch is saved, in further calls that ask only them (`askLeftOut`) as long as each asks at least one more, so a saved batch is always complete. Lessons, quizzes and session plans are stored as `chapters[].parts[]` (ids such as `c01`, `c01p01`); the UI shows a chapter's parts only when it has more than one. A part is a sitting: a quiz part is taken as an attempt (`POST /api/outputs/:id/attempts` with `partId`) whose questions are checked one at a time, each right after it is answered (`POST /api/outputs/:id/answers` with `attemptId`; once per attempt, again only after failed grading); a part's score is its newest attempt with every question graded. A quiz can also be practised whole (Practice all): `POST /api/outputs/:id/attempts` with `{ practice: 'start' }` starts a round of every question in an order the server draws, and `{ practice: 'next' }`, once the round's answers to questions still in the quiz are graded, starts a round, in a new order, of every question of the quiz not yet `correct` in any of its rounds (so questions added or changed by hand join and deleted ones drop out), until nothing is left. Rounds are attempts without a part (`attempts.practice_id`, the first round's id, and `question_ids`, the round's questions in order) and never count toward part scores. `QuizSession` (`src/lib/study/quiz.svelte.ts`) holds the quiz's mode, place, drafts and checks, with what is on screen as a `Sitting` (a part's attempt or the practice's round); `QuizAttempt.svelte` switches between the modes and shows a part one question at a time with a question strip and the part's results, `QuizPractice.svelte` shows the rounds with their progress and results, and both ask through `QuizQuestion.svelte`. The answer sheet (mode `sheet`, `QuizAnswerSheet.svelte`) shows every question solved without reading anything from the server: `QuestionCard` and `FieldInput` with `solved` put the right answers in place of inputs, the explanation opens on request, and `src/lib/study/answer-sheet.ts` matches a text search against what the sheet shows (the text with its answers in place, listed options and further accepted answers). Questions are also added, corrected and deleted there by hand: `QuestionForm.svelte` (Superforms on `questionEditSchema`, one `QuestionFieldEditor.svelte` per field, helpers in `src/lib/study/question-form.ts`, and a preview through `QuestionCard`) writes the body, fields and explanation, and `QuizSession` sends them to `POST /api/outputs/:id/questions` (`{ partId, question }`, appended with a fresh id) or `PUT`/`DELETE /api/outputs/:id/questions/:questionId` and keeps the quiz each returns (polls never replace it). `src/lib/server/quiz-edit.ts` applies them: an edit keeps the id, citations and `sourceExercise`; when what was asked changed (`askedTheSame`: the body, the fields' ids, types, order, display and unit, and the options' ids and texts) the question's answers are deleted, otherwise its graded answers are regraded (`regraded`, which keeps an essay grade whose model answer and rubric stayed and otherwise queues a `grade` job); a deleted question takes its answers along, and a part keeps at least one question. All three are refused while a `grade` job of the quiz is active and recompute `outputs.citations`. A study session runs part by part. Outputs keep their own files under `DATA_DIR/outputs/<outputId>`: `images/` (source figures copied from the job workspace and generated illustrations) and `clips/`.
- Lessons: `src/lib/server/lesson.ts` writes chapters of parts of sections (section ids count within the chapter, across its parts); a section is one to five beats (a slide and its narration; the narration teaches everything the questions ask, and a slide shows only what its narration says), and each question names the beat it follows (`after`), so short checks come between beats and questions that combine them, and exercises asked later (`askLeftOut`), after the last; questions stay ordered by `after`. A lesson asks a source exercise whole only when it can be answered as one step; a longer one is led through in several short questions, each with its `sourceExercise`, at `comprehensive` coverage, and otherwise left for Claude's own questions on what it practises (`ExerciseUse` in `src/lib/server/outline.ts`; quizzes ask exercises as they stand). Slides are a lesson image or Markdown content. Answers go to `answers` (`POST /api/outputs/:id/answers`, without an attempt; the newest per question counts); closed questions are graded at once, written answers by the `grade` job. After an answer the tutor says only the notes on its mistakes (`mistakeNotes`) and Claude's feedback on written fields, which is said even when the answer is fully right; a closed answer without mistakes says nothing. `LessonSession` (`src/lib/study/lesson.svelte.ts`) holds the learner's place, answers and audio; `LessonPlayer.svelte` shows it.
- Lesson voice: optional and chosen per lesson (off, on demand, everything now; changeable later). `src/lib/server/lesson-voice.ts` voices a clip the first time it is asked for and stores it under `clips/`; `POST /api/outputs/:id/clips/:key` voices, `GET` only serves what exists, so reading never spends credits. Clip keys are looked up in the lesson or answer, never joined into a path unchecked: a beat id, a note (`<question>-<field>` or `<question>-<field>-<option>`), Claude's feedback on a written answer (`written-<answer>`), and `answer-<answer>`, which joins the note clips of the answer's mistakes and its `written-` clip with `joinMp3`, so each note is voiced once however often it is said. A `voice` job on the `speech` queue pre-voices all explanations; notes are voiced when first needed. Clips are voiced through `speakAligned`, writing their character timings to `clips/<key>.json` before the clip; the POST answers with an explanation's sentences and their start times (`beatSentences`, through `clipSentences` in `src/lib/server/read-along.ts`), and with the text shown `LessonSession` highlights the spoken sentence (`spoken`, from the audio's time) and plays from a clicked one (`playFrom`, through `playOnClick` in `src/lib/read-along.svelte.ts`, shared with the audio summary's transcript). `LessonSession` counts requests to play, so an overtaken start never plays or reports anything, and a start cut short by the learner (`AbortError`) is never an error.
- Bluetooth output: it powers down in silence and can cut off the first words of a clip. Do not keep it awake with quiet looped noise; that was tried and is audible.
- Illustrations: `src/lib/server/gemini.ts` generates lesson slides with Nano Banana 3 through Google's Interactions API, only when the lesson asked for it. Claude picks each slide (a source figure, an illustration or Markdown content such as a Mermaid diagram) for what best supports the narration while the learner listens, with no fixed order or count, and uses a source figure only when it is legible and focused on the beat. `GEMINI_API_KEY` stays in that module, never in Claude, commands or browser code; pictures already on disk are not generated again.
- Claude: `src/lib/server/claude.ts` is the only user of `@anthropic-ai/claude-agent-sdk`. Runs use `tools: []` (no built-in Claude Code tools), `settingSources: []`, `permissionMode: 'dontAsk'` and the in-process `studyloom` MCP tools (`workspaceTools`: run_command, read_file, view_image, crop_image, transcribe_audio), never Bash or web tools. The Claude Code process gets only `claudeEnvironment()`, whose single secret is `CLAUDE_CODE_OAUTH_TOKEN`; there is no login UI and no API-key path. Models come live from `supportedModels()`: store the alias (`default`, `opus`, …), never a pinned version, and treat unknown stored IDs via `offeredModel` (grading, study sessions and job retries fall back to the default). Generation jobs return structured output (`claudeResult` with a Zod schema); only ingestion writes file artifacts (validated review batches or `extracted.json` through `runClaudeWithArtifact`).
- Ingestion: `src/lib/server/extract.ts` sniffs the original by content, never by extension. Plain text (`textSections`) and audio/video (FFmpeg + ElevenLabs `transcribeFile`) are stored without Claude; PDFs and Office/OpenDocument documents render every page and use sequential visual review batches of at most eight units with required image delivery and validated page-owned chunks (the server assigns chunk and figure locators from the unit); spreadsheets use `scripts/prepare-spreadsheet.py` through `/usr/bin/python3` and deployment `python3-uno` for cell/formula metadata plus rendered sheet regions in the same review pipeline. Preserve sheet/range locators, original-cache versus imported-value provenance, and preparation limitations. Do not save the original or enable macros/external-link updates. Document and workbook preparation failures fail the job; markup, images, unknown formats and other preparation failures use the agentic prompt. Persist each validated visual review batch and its figures under the material’s private reviews directory before updating the saved unit count. A Claude usage limit pauses visual review until a manual retry of the same job. Publish the assembled extraction only after every unit is complete. Server tools run through `runTool`, Claude's commands through `runCommand` (`src/lib/server/commands.ts`), both with the workspace as cwd and a secrets-free environment.
- Extraction format (`EXTRACTION_FORMAT` in `src/lib/server/jobs.ts`): what Claude extracts is Markdown (`materials.content_format`; text files, pasted text and transcripts stay `plain`): GFM tables, LaTeX math, Mermaid for diagrams whose structure is exact, and figures cut out with the `crop_image` tool (`src/lib/server/figures.ts`, FFmpeg) and referenced as `figure:<path>`, which `saveIngestion` stores as assets and rewrites to `asset:<uuid>`. Every exercise-like passage is its own chunk of kind `exercise` (the exercise sort decides what is an exercise), answer keys are kind `solution` with visual marks written out (`- [x]`, `X`). `validatePages` requires every figure reference to have its asset and every asset to be shown.
- Exercise sets: after each Markdown extraction, `sortExercises` (`src/lib/server/exercises.ts`) has Claude sort the chunks extracted as `exercise` or `solution` into exercises, reading the compact `exercise-map.json`: each with its set as the source names it, chapter, label, chunks in order, solutions and the text chunks it relies on (`source_exercises`). Guiding questions and reading instructions tied to the layout become text, and chunk kinds follow the sort. `settleSort` mends unknown or doubly claimed locators and rejects only a candidate left unplaced. An exercise is identified by `{ materialId, locator: chunks[0] }`, as in `question.sourceExercise`.
- Audio summaries: Claude writes a cited script of speaker turns batch by batch along the outline (`audioBatchSchema(style)`: a narration, or a tutor and learner dialogue; the first batch opens the summary, the last closes it). The assembled script (`audioScriptSchema(style)`) marks the first turn of each chapter and part. Then `voiceClips` in `src/lib/server/voicing.ts` voices it turn by turn through `speakAligned` in `src/lib/server/elevenlabs.ts` (ElevenLabs `with-timestamps`), each speaker in their own voice and stitched only to earlier requests in that voice, using the voices and speech model the user picked from the account's live lists; each clip's character timings are written to `parts/<key>.json` before the clip, so every saved clip has them. `readAlongChapters` (`src/lib/server/read-along.ts`) splits turns into sentences and stores `audio.chapters → parts → turns → sentences` with the time each sentence starts in the joined MP3 (estimated from its position when the timings do not match the text). Thinking pauses and speaker changes become silent MP3 frames from `silenceMp3` in `src/lib/server/audio.ts`, and `joinMp3` appends the part files one at a time without their ID3 tags and Xing/Info header frames (`mp3Body`; Safari otherwise reports the first part's length for the whole file); never re-encode. Parts and the script stay under `DATA_DIR/audio/<jobId>` until the output is saved, so retries never pay twice. `ELEVENLABS_API_KEY` stays in that module, never in Claude, commands or browser code. The page reads along (`AudioSummary.svelte` with `ReadAlong` in `src/lib/read-along.svelte.ts` and the timeline in `src/lib/read-along.ts`): the spoken sentence is highlighted in its speaker's colour (`--tutor` for narrator and tutor, `--learner`), the window scrolls it to a fixed reading line until the listener scrolls by hand, and the player bar always shows the chapter and part playing. `removeOrphanFiles` (`src/lib/server/endpoints/queries.ts`, at startup) removes folders under `DATA_DIR/audio` and `DATA_DIR/outputs` that belong to no output and no job.
- Transcription is ElevenLabs only: `transcribeFile` in `src/lib/server/elevenlabs.ts` (batch, with speaker labels; uploads and recording recovery) and `src/lib/server/realtime-asr.ts` (realtime, VAD-committed segments, no speaker labels; recordings and study sessions). The Scribe model IDs are constants there because ElevenLabs lists no transcription models.
- Study sessions: a `session` job has Claude write a cited plan (`studyPlanSchema`: an intro, then chapters of parts of segments) and voices its intro, explanations and questions as PCM clips under `DATA_DIR/audio/<outputId>/parts`, with their character timings (`aligned`, `parts/<key>.json`). A run covers one sitting (`planSittings`; `study_runs.part_index`, started with `POST /api/outputs/:id/runs` and `{ part }`) from its first segment to its end; segment indices, clip keys and answers count across the whole plan, and the intro plays only before the first segment. `src/server/study-socket.ts` runs a session: it plays the clips, listens through `src/lib/server/realtime-asr.ts` (shared with recordings), collects an answer with `AnswerCollector` (`src/lib/server/study-run.ts`) until the learner presses I'm done (pauses never end an answer), and streams Claude's graded reply through `TutorConversation` (`src/lib/server/tutor.ts`) into `speakStream`. Each run has one tool-less `ClaudeConversation`; the primer (the sitting's segments, their cited excerpts, answers so far) is its system prompt, so a failed turn restarts the session from the saved answers and retries once if nothing was spoken. Runs and answers live in `study_runs` and `study_answers`; feedback is saved before it is confirmed as played, so a resumed run says it again exactly once. The browser opens the microphone only while the tutor listens; answer audio is never stored. The caption follows the voice: a saved clip's `clip` event carries its timed sentences (`clipSentences`), while a reply sends each speakable chunk as a `caption` once Claude writes it (still shown after a skip) and a `mark` right before that chunk's PCM, which the browser times by the audio received so far (`PcmPlayer.receivedMs`); `TutorSession` highlights the sentence at `PcmPlayer.positionMs`. Saved feedback said again is chunked and marked the same way.
- Browser audio is 24 kHz signed 16-bit mono PCM. Persist and acknowledge chunks before discarding them; retain exact sample offsets. Never replay recovery backlog into a live stream faster than real time.
- Native processing packages belong in `railpack.json` (`deploy.aptPackages`), inside the deployed app image. Their absence from a development terminal does not block implementation, type checks, unit tests or builds.
- Generate migrations with `pnpm db:generate` and apply with `pnpm db:migrate`. Run a single application replica with persistent PostgreSQL and `/data` storage.
- Run `pnpm check`, `pnpm test` and `pnpm build` before finishing changes to these flows. Native/browser integration checks run where the required runtime and configured services exist; report their actual coverage.
