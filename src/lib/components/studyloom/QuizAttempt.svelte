<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { ArrowLeft, ArrowRight } from '@lucide/svelte';
	import {
		answersSchema,
		quizQuestions,
		type FieldValue,
		type Material,
		type ProviderLimitInfo,
		type Question,
		type QuestionAnswer,
		type QuizAttempt,
		type QuizPart,
		type StudyOutput
	} from '#lib/domain.js';
	import Button from '#lib/components/ui/button/button.svelte';
	import { waitForJob } from '#lib/polling.js';
	import { api, dateLabel, errorText, limitOf, plural } from '#lib/ui.js';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import LimitNotice from './LimitNotice.svelte';
	import QuestionCard from './QuestionCard.svelte';

	/**
	 * A quiz, handed in part by part: each part of a chapter is answered, graded and tried again on
	 * its own, and the quiz's standing adds up the newest score of every part.
	 */
	let {
		output,
		attempts,
		materials,
		onRefresh
	}: {
		output: StudyOutput;
		attempts: QuizAttempt[];
		materials: Material[];
		onRefresh: () => void | Promise<void>;
	} = $props();
	const quiz = untrack(() => output.quiz);
	const questions = quiz ? quizQuestions(quiz) : [];
	const DRAFT = untrack(() => `studyloom:quiz-draft:${output.id}`);
	const tidy = (points: number) => Math.round(points * 100) / 100;

	/** A part with where it sits in the quiz and what it is worth. */
	interface Sheet {
		part: QuizPart;
		chapter: number;
		/** Its name in the list of parts, and above its questions. */
		label: string;
		heading: string;
		ids: Set<string>;
		max: number;
	}
	const sheets: Sheet[] = (quiz?.chapters ?? []).flatMap((chapter, c) =>
		chapter.parts.map((part, p) => {
			const divided = chapter.parts.length > 1;
			return {
				part,
				chapter: c,
				label: divided ? `Part ${p + 1} · ${part.title}` : `${c + 1}. ${chapter.title}`,
				heading: divided
					? `${c + 1}. ${chapter.title} · Part ${p + 1}: ${part.title}`
					: `${c + 1}. ${chapter.title}`,
				ids: new Set(part.questions.map((question) => question.id)),
				max: tidy(
					part.questions.reduce(
						(sum, question) =>
							sum + question.fields.reduce((points, field) => points + field.points, 0),
						0
					)
				)
			};
		})
	);
	/** The parts by chapter, each with its place in `sheets`. */
	const groups = (quiz?.chapters ?? []).map((chapter, c) => ({
		chapter,
		entries: sheets
			.map((sheet, index) => ({ sheet, index }))
			.filter(({ sheet }) => sheet.chapter === c)
	}));
	/** Where each question's answer sits in the form, which holds every question of the quiz. */
	const positions = Object.fromEntries(questions.map((question, index) => [question.id, index]));

	const blank = (): QuestionAnswer[] =>
		questions.map((question) => ({ questionId: question.id, values: {} }));
	/** Answers typed earlier in this browser and not handed in yet. */
	function draft(): QuestionAnswer[] {
		try {
			const saved = answersSchema.safeParse(JSON.parse(localStorage.getItem(DRAFT) ?? 'null'));
			if (!saved.success) return blank();
			return blank().map(
				(answer) =>
					saved.data.answers.find((item) => item.questionId === answer.questionId) ?? answer
			);
		} catch {
			return blank();
		}
	}
	const editor = superForm(defaults({ answers: draft() }, zod4(answersSchema)), {
		validators: zod4Client(answersSchema),
		SPA: true,
		dataType: 'json',
		id: untrack(() => `quiz-attempt-${output.id}`)
	});
	const { form } = editor;
	let busy = $state(false);
	/** Why the last hand-in of a part failed, by part id; `limit` when a usage limit refused it. */
	let errors = $state.raw<Record<string, { message: string; limit?: ProviderLimitInfo }>>({});
	const failure = (cause: unknown) => ({ message: errorText(cause), limit: limitOf(cause) });
	let partIndex = $state(0);
	/** The attempt each part shows in place of its draft, by part id. */
	let viewing = $state.raw<Record<string, string>>({});
	/** How often each part was tried again; each time its options appear in a new order. */
	let rounds = $state.raw<Record<string, number>>({});
	let confirming = $state(false);
	const lifetime = new AbortController();

	/** An attempt counts for every part whose questions it graded; older ones graded the whole quiz. */
	let attemptsByPart = $derived(
		Object.fromEntries(
			sheets.map((sheet) => [
				sheet.part.id,
				attempts.filter((attempt) =>
					attempt.grades.some((grade) => sheet.ids.has(grade.questionId))
				)
			])
		)
	);
	/** A part's share of an attempt, which may have graded other parts too. */
	function scoreIn(attempt: QuizAttempt, sheet: Sheet) {
		const grades = attempt.grades.filter((grade) => sheet.ids.has(grade.questionId));
		return {
			score: tidy(grades.reduce((sum, grade) => sum + grade.score, 0)),
			max: tidy(grades.reduce((sum, grade) => sum + grade.maxScore, 0))
		};
	}
	/** The part's newest graded attempt, which is what its standing is. */
	const newestScored = (sheet: Sheet) =>
		attemptsByPart[sheet.part.id]?.find((attempt) => attempt.status === 'complete');
	/** The attempt a part shows instead of its draft: one that is being graded or was graded. */
	function shownIn(sheet: Sheet) {
		const id = viewing[sheet.part.id];
		const attempt = id ? attempts.find((item) => item.id === id) : undefined;
		return attempt?.status === 'failed' ? undefined : attempt;
	}

	let sheet = $derived(sheets[partIndex]);
	let current = $derived(sheet ? shownIn(sheet) : undefined);
	let locked = $derived(busy || Boolean(current));
	let standing = $derived.by(() => {
		const scored = sheets.flatMap((item) => {
			const attempt = newestScored(item);
			return attempt ? [scoreIn(attempt, item).score] : [];
		});
		return {
			earned: tidy(scored.reduce((sum, score) => sum + score, 0)),
			possible: tidy(sheets.reduce((sum, item) => sum + item.max, 0)),
			handedIn: scored.length
		};
	});

	const filled = (value: FieldValue | undefined) =>
		value === true ||
		(typeof value === 'string' && value.trim() !== '') ||
		(Array.isArray(value) && value.length > 0);
	/** What a question shows: the answer given in an attempt, or what is being typed. */
	function valuesOf(question: Question, attempt: QuizAttempt | undefined) {
		if (attempt)
			return attempt.answers.find((answer) => answer.questionId === question.id)?.values ?? {};
		return $form.answers[positions[question.id]]?.values ?? {};
	}
	function setDraft(question: Question, values: Record<string, FieldValue>) {
		$form.answers[positions[question.id]].values = values;
	}
	const answeredIn = (item: Sheet) => {
		const attempt = shownIn(item);
		return item.part.questions.filter((question) =>
			Object.values(valuesOf(question, attempt)).some(filled)
		).length;
	};
	let answered = $derived(sheet ? answeredIn(sheet) : 0);

	/** Keeps what is typed into parts that are not handed in; a handed-in part lives in its attempt. */
	function saveDraft() {
		const handedIn = new Set(
			sheets.filter((item) => viewing[item.part.id]).flatMap((item) => [...item.ids])
		);
		try {
			localStorage.setItem(
				DRAFT,
				JSON.stringify({
					answers: $form.answers.filter((answer) => !handedIn.has(answer.questionId))
				})
			);
		} catch {
			// Without storage the answers simply live until the page is left.
		}
	}
	function withoutPart<T>(record: Record<string, T>, partId: string) {
		return Object.fromEntries(Object.entries(record).filter(([id]) => id !== partId));
	}
	async function send() {
		const item = sheet;
		if (busy || !item || !(await editor.validateForm({ update: true })).valid) return;
		const partId = item.part.id;
		busy = true;
		errors = withoutPart(errors, partId);
		let jobId: string | undefined;
		try {
			const result = await api<{ attemptId: string; jobId?: string }>(
				`/api/outputs/${output.id}/attempts`,
				{
					body: {
						partId,
						answers: $form.answers.filter((answer) => item.ids.has(answer.questionId))
					}
				}
			);
			viewing = { ...viewing, [partId]: result.attemptId };
			saveDraft();
			jobId = result.jobId;
			await onRefresh();
		} catch (cause) {
			errors = { ...errors, [partId]: failure(cause) };
		} finally {
			busy = false;
		}
		// Written answers are graded by a job; meanwhile the other parts can be answered.
		if (!jobId) return;
		const job = await waitForJob(jobId, lifetime.signal).catch((cause) => {
			errors = { ...errors, [partId]: failure(cause) };
			return null;
		});
		if (!job) return;
		await onRefresh();
		if (job.status === 'succeeded') return;
		// The answers are still in the form, so they can be handed in again.
		viewing = withoutPart(viewing, partId);
		saveDraft();
		errors = {
			...errors,
			[partId]: {
				message: job.error ?? 'Grading did not complete. You can submit these answers again.',
				limit: job.limit
			}
		};
	}
	function submit(event: SubmitEvent) {
		event.preventDefault();
		if (sheet && answered < sheet.part.questions.length) confirming = true;
		else void send();
	}
	function showAttempt(item: Sheet, attempt: QuizAttempt) {
		errors = withoutPart(errors, item.part.id);
		if (attempt.status !== 'failed') {
			viewing = { ...viewing, [item.part.id]: attempt.id };
			saveDraft();
			return;
		}
		// An attempt that could not be graded comes back as answers to hand in again.
		viewing = withoutPart(viewing, item.part.id);
		$form.answers = $form.answers.map((answer) =>
			item.ids.has(answer.questionId)
				? (attempt.answers.find((given) => given.questionId === answer.questionId) ?? {
						questionId: answer.questionId,
						values: {}
					})
				: answer
		);
		saveDraft();
	}
	/** Clears one part's answers for a new try, with its options in a new order. */
	function tryAgain(item: Sheet) {
		const partId = item.part.id;
		rounds = { ...rounds, [partId]: (rounds[partId] ?? 0) + 1 };
		viewing = withoutPart(viewing, partId);
		errors = withoutPart(errors, partId);
		$form.answers = $form.answers.map((answer) =>
			item.ids.has(answer.questionId) ? { questionId: answer.questionId, values: {} } : answer
		);
		saveDraft();
	}
	onDestroy(() => lifetime.abort());
</script>

{#snippet entry(item: Sheet, index: number)}
	{@const selected = index === partIndex}
	{@const scored = newestScored(item)}
	{@const grading = attemptsByPart[item.part.id]?.[0]?.status === 'grading'}
	<button
		type="button"
		class={[
			'flex w-full flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-3 py-2 text-left text-sm hover:bg-muted/50',
			selected && 'bg-muted font-medium'
		]}
		aria-current={selected ? 'step' : undefined}
		onclick={() => (partIndex = index)}
	>
		<span class="min-w-0 break-words">{item.label}</span>
		<span class="text-xs font-normal text-muted-foreground tabular-nums">
			{answeredIn(item)} of {item.part.questions.length} answered{grading
				? ' · Grading…'
				: scored
					? ` · ${scoreIn(scored, item).score} / ${item.max} points`
					: ''}
		</span>
	</button>
{/snippet}

{#if quiz && sheet}
	{@const partAttempts = attemptsByPart[sheet.part.id] ?? []}
	{@const error = errors[sheet.part.id]}
	{#if sheets.length > 1}
		<div class="mb-6 space-y-4">
			<p class="text-sm">
				<span class="font-semibold">Overall: {standing.earned} / {standing.possible} points</span>
				<span class="text-muted-foreground">
					· newest score of each part · {standing.handedIn} of {plural(sheets.length, 'part')} handed
					in
				</span>
			</p>
			<nav aria-label="Quiz parts">
				<ol class="max-h-96 divide-y overflow-y-auto border">
					{#each groups as { chapter, entries }, c (chapter.id)}
						<li>
							{#if entries.length > 1}
								<p class="px-3 pt-2 pb-1 text-sm font-medium">{c + 1}. {chapter.title}</p>
								<ol class="pb-1 pl-3">
									{#each entries as { sheet: item, index } (item.part.id)}
										<li>{@render entry(item, index)}</li>
									{/each}
								</ol>
							{:else}
								{@render entry(entries[0].sheet, entries[0].index)}
							{/if}
						</li>
					{/each}
				</ol>
			</nav>
			<h2 class="text-lg font-medium">{sheet.heading}</h2>
		</div>
	{/if}
	{#if partAttempts.length}
		<details class="mb-6">
			<summary class="cursor-pointer text-sm text-muted-foreground underline underline-offset-4">
				Previous attempts ({partAttempts.length})
			</summary>
			<div class="mt-3 flex flex-wrap gap-2">
				{#each partAttempts as attempt (attempt.id)}
					{@const share = scoreIn(attempt, sheet)}
					<Button
						variant="outline"
						size="sm"
						disabled={busy}
						onclick={() => showAttempt(sheet, attempt)}
					>
						{dateLabel(attempt.createdAt)} · {attempt.status === 'complete'
							? `${share.score}/${share.max}`
							: attempt.status}
					</Button>
				{/each}
			</div>
		</details>
	{/if}
	{#if current?.status === 'complete'}
		{@const share = scoreIn(current, sheet)}
		<div
			class="mb-6 flex flex-wrap items-center justify-between gap-3 border-l-2 border-primary bg-muted p-4"
		>
			<div>
				<p class="text-lg font-semibold">Score: {share.score} / {share.max}</p>
				<p class="mt-1 text-sm text-muted-foreground">
					Review the feedback and return to the cited sources.
				</p>
			</div>
			<Button variant="outline" onclick={() => tryAgain(sheet)}>Try again</Button>
		</div>
	{/if}
	<form onsubmit={submit} class="space-y-8" novalidate>
		{#key `${sheet.part.id}:${rounds[sheet.part.id] ?? 0}`}
			{#each sheet.part.questions as question (question.id)}
				<div class="border-b pb-7">
					<QuestionCard
						{question}
						bind:values={() => valuesOf(question, current), (values) => setDraft(question, values)}
						grade={current?.grades.find((item) => item.questionId === question.id)}
						{locked}
						heading={`Question ${positions[question.id] + 1} of ${questions.length}`}
						outputId={output.id}
						projectId={output.projectId}
						{materials}
						onChange={saveDraft}
					/>
				</div>
			{/each}
		{/key}
		{#if sheets.length > 1}
			<div class="flex flex-wrap justify-between gap-2">
				<Button variant="outline" disabled={partIndex === 0} onclick={() => partIndex--}>
					<ArrowLeft />Previous part
				</Button>
				<Button
					variant="outline"
					disabled={partIndex === sheets.length - 1}
					onclick={() => partIndex++}
				>
					Next part<ArrowRight />
				</Button>
			</div>
		{/if}
		{#if error?.limit}
			<LimitNotice
				limit={error.limit}
				note="Your answers are still in the form. Submit them again then."
			/>
		{:else if error}
			<p role="alert" class="text-sm text-destructive">{error.message}</p>
		{/if}
		{#if current?.status !== 'complete'}
			<div class="flex flex-wrap items-center gap-3">
				<Button type="submit" disabled={locked}>
					{locked ? 'Grading your answers…' : 'Submit answers'}
				</Button>
				<p class="text-sm text-muted-foreground">
					{answered} of {plural(sheet.part.questions.length, 'question')} answered
				</p>
			</div>
		{/if}
	</form>
	<ConfirmDialog
		bind:open={confirming}
		title={`Submit with ${plural(sheet.part.questions.length - answered, 'unanswered question')}?`}
		description="Questions without an answer score no points."
		confirmLabel="Submit"
		onConfirm={() => void send()}
	/>
{/if}
