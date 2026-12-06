<script lang="ts">
	import { onDestroy, tick, untrack } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import {
		ArrowLeft,
		ArrowRight,
		Check,
		Flag,
		Lightbulb,
		LoaderCircle,
		RotateCcw,
		TriangleAlert,
		X
	} from '@lucide/svelte';
	import type { Material, Question, QuizAttempt, StudyOutput } from '#lib/domain.js';
	import Button from '#lib/components/ui/button/button.svelte';
	import { QuizSession, type Mark, type Sheet } from '#lib/study/quiz.svelte.js';
	import { dateLabel, plural } from '#lib/ui.js';
	import LimitNotice from './LimitNotice.svelte';
	import QuestionCard from './QuestionCard.svelte';

	/**
	 * A quiz, taken part by part and question by question: each answer is checked as soon as it is
	 * given, and a part's score is its newest finished attempt.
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
	const session = quiz
		? new QuizSession(
				untrack(() => output.id),
				quiz,
				() => attempts,
				() => onRefresh()
			)
		: undefined;
	onDestroy(() => session?.destroy());

	/** The question on screen, focused when it changes so the page scrolls to it. */
	let stage = $state<HTMLElement>();
	let nextButton = $state<HTMLButtonElement | null>(null);
	/** The cards, by part, attempt and question, whose worked explanation the learner asked for. */
	const explained = new SvelteSet<string>();

	const markLabel: Record<Mark, string> = {
		open: 'not checked',
		correct: 'correct',
		partial: 'partly right',
		incorrect: 'not quite',
		grading: 'being graded',
		failed: 'grading failed'
	};
	async function go(step: string) {
		session?.show(step);
		await tick();
		stage?.focus();
	}
	async function openPart(index: number) {
		session?.openPart(index);
		await tick();
		stage?.focus();
	}
	async function check(question: Question, reveal = false) {
		if (!session) return;
		const checked = reveal ? await session.reveal(question) : await session.check(question);
		if (!checked) return;
		await tick();
		nextButton?.focus();
	}
	/** Reveals the answers without one given, for no points, with the worked explanation. */
	function explain(question: Question, card: string) {
		explained.add(card);
		void check(question, true);
	}
	async function tryAgain(sheet: Sheet) {
		await session?.tryAgain(sheet);
		await tick();
		stage?.focus();
	}
</script>

{#snippet entry(item: Sheet, index: number)}
	{@const selected = index === session!.partIndex}
	{@const finished = session!.newestFinished(item)}
	{@const newest = session!.attemptsOf(item)[0]}
	<button
		type="button"
		class={[
			'flex w-full flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-3 py-2 text-left text-sm hover:bg-muted/50',
			selected && 'bg-muted font-medium'
		]}
		aria-current={selected ? 'step' : undefined}
		onclick={() => openPart(index)}
	>
		<span class="min-w-0 break-words">{item.label}</span>
		<span class="text-xs font-normal text-muted-foreground tabular-nums">
			{session!.checkedCount(item, newest)} of {item.part.questions.length} checked{session!.grading(
				item
			)
				? ' · Grading…'
				: finished
					? ` · ${session!.scoreOf(finished)} / ${item.max} points`
					: ''}
		</span>
	</button>
{/snippet}

{#snippet markIcon(mark: Mark)}
	{#if mark === 'correct'}
		<Check class="size-4 shrink-0 text-primary" aria-hidden="true" />
	{:else if mark === 'partial' || mark === 'incorrect'}
		<X class="size-4 shrink-0 text-warning" aria-hidden="true" />
	{:else if mark === 'grading'}
		<LoaderCircle class="size-4 shrink-0 animate-spin text-muted-foreground" aria-hidden="true" />
	{:else if mark === 'failed'}
		<TriangleAlert class="size-4 shrink-0 text-warning" aria-hidden="true" />
	{:else}
		<span class="size-4 shrink-0" aria-hidden="true"></span>
	{/if}
{/snippet}

{#if session && session.sheet && session.shown}
	{@const sheet = session.sheet}
	{@const { attempt, ordinal, current } = session.shown}
	{@const questions = sheet.part.questions}
	{@const step = session.stepOf(sheet)}
	{@const allChecked = session.checkedCount(sheet, attempt) === questions.length}
	{@const older = session.attemptsOf(sheet).filter((item) => item.id !== attempt?.id)}
	{#if session.sheets.length > 1}
		<div class="mb-6 space-y-4">
			<p class="text-sm">
				<span class="font-semibold">
					Overall: {session.standing.earned} / {session.standing.possible} points
				</span>
				<span class="text-muted-foreground">
					· newest finished score of each part · {session.standing.finished} of {plural(
						session.sheets.length,
						'part'
					)} finished
				</span>
			</p>
			<nav aria-label="Quiz parts">
				<ol class="max-h-96 divide-y overflow-y-auto border">
					{#each quiz!.chapters as chapter, c (chapter.id)}
						{@const entries = session.sheets
							.map((item, index) => ({ item, index }))
							.filter(({ item }) => item.chapter === c)}
						<li>
							{#if entries.length > 1}
								<p class="px-3 pt-2 pb-1 text-sm font-medium">{c + 1}. {chapter.title}</p>
								<ol class="pb-1 pl-3">
									{#each entries as { item, index } (item.part.id)}
										<li>{@render entry(item, index)}</li>
									{/each}
								</ol>
							{:else if entries[0]}
								{@render entry(entries[0].item, entries[0].index)}
							{/if}
						</li>
					{/each}
				</ol>
			</nav>
			<h2 class="text-lg font-medium">{sheet.heading}</h2>
		</div>
	{/if}

	{#if !current || older.length}
		<div class="mb-5 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
			{#if !current && attempt}
				<p class="text-muted-foreground">
					Reviewing the attempt of {dateLabel(attempt.createdAt)}.
				</p>
				<Button variant="outline" size="sm" onclick={() => session.viewAttempt(sheet, undefined)}>
					<ArrowLeft />Back to current attempt
				</Button>
			{:else}
				<details>
					<summary class="cursor-pointer text-muted-foreground underline underline-offset-4">
						Previous attempts ({older.length})
					</summary>
					<div class="mt-3 flex flex-wrap gap-2">
						{#each older as item (item.id)}
							<Button
								variant="outline"
								size="sm"
								onclick={() => session.viewAttempt(sheet, item.id)}
							>
								{dateLabel(item.createdAt)} · {session.finished(sheet, item)
									? `${session.scoreOf(item)}/${sheet.max}`
									: `${session.checkedCount(sheet, item)} of ${questions.length} checked`}
							</Button>
						{/each}
					</div>
				</details>
			{/if}
		</div>
	{/if}

	<div class="mb-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
		<ol class="flex flex-wrap gap-1.5" aria-label="Questions of this part">
			{#each questions as question, index (question.id)}
				{@const mark = session.markOf(session.answerIn(attempt, question.id))}
				{@const label = `Question ${index + 1}, ${markLabel[mark]}`}
				<li>
					<button
						type="button"
						class={[
							'flex size-8 items-center justify-center border text-xs font-medium tabular-nums transition-colors',
							mark === 'open' && 'text-muted-foreground hover:bg-muted',
							mark === 'correct' && 'border-primary bg-primary text-primary-foreground',
							(mark === 'partial' || mark === 'incorrect') && 'border-warning bg-warning/15',
							mark === 'grading' && 'animate-pulse border-dashed',
							mark === 'failed' && 'border-dashed border-warning',
							step === question.id && 'ring-2 ring-ring ring-offset-1 ring-offset-background'
						]}
						aria-label={label}
						title={label}
						aria-current={step === question.id ? 'step' : undefined}
						onclick={() => go(question.id)}
					>
						{index + 1}
					</button>
				</li>
			{/each}
			{#if allChecked}
				<li>
					<button
						type="button"
						class={[
							'flex h-8 items-center gap-1 border px-2 text-xs font-medium hover:bg-muted',
							step === 'results' && 'ring-2 ring-ring ring-offset-1 ring-offset-background'
						]}
						aria-current={step === 'results' ? 'step' : undefined}
						onclick={() => go('results')}
					>
						<Flag class="size-3.5" aria-hidden="true" />Results
					</button>
				</li>
			{/if}
		</ol>
		<p class="text-sm text-muted-foreground tabular-nums">
			{session.checkedCount(sheet, attempt)} of {questions.length} checked · {session.scoreOf(
				attempt
			)} / {sheet.max} points{session.finished(sheet, attempt) ? '' : ' so far'}
		</p>
	</div>

	<div bind:this={stage} tabindex="-1" class="scroll-mt-6 outline-none">
		{#if step === 'results'}
			{@const marks = questions.map((question) =>
				session.markOf(session.answerIn(attempt, question.id))
			)}
			{@const count = (wanted: Mark[]) => marks.filter((mark) => wanted.includes(mark)).length}
			{@const tally = [
				[count(['correct']), 'right'],
				[count(['partial']), 'partly right'],
				[count(['incorrect']), 'not quite'],
				[count(['grading']), 'being graded'],
				[count(['open', 'failed']), 'not checked']
			] as const}
			<section class="space-y-5" aria-label="Results of this part">
				<div
					class="flex flex-wrap items-center justify-between gap-3 border-l-2 border-primary bg-muted p-4"
				>
					<div>
						<p class="text-lg font-semibold">
							Part score: {session.scoreOf(attempt)} / {sheet.max}
						</p>
						<p class="mt-1 text-sm text-muted-foreground">
							{tally
								.filter(([n]) => n > 0)
								.map(([n, what]) => `${n} ${what}`)
								.join(' · ')}
						</p>
					</div>
					<div class="flex flex-wrap gap-2">
						{#if current}
							<Button
								variant="outline"
								disabled={Boolean(session.busy)}
								onclick={() => tryAgain(sheet)}
							>
								<RotateCcw />Try again
							</Button>
						{/if}
						{#if session.partIndex < session.sheets.length - 1}
							<Button onclick={() => openPart(session.partIndex + 1)}>
								Next part<ArrowRight />
							</Button>
						{/if}
					</div>
				</div>
				{#if session.errors[sheet.part.id]?.limit}
					<LimitNotice limit={session.errors[sheet.part.id].limit!} note="Try again then." />
				{:else if session.errors[sheet.part.id]}
					<p role="alert" class="text-sm text-destructive">
						{session.errors[sheet.part.id].message}
					</p>
				{/if}
				<ol class="divide-y border">
					{#each questions as question, index (question.id)}
						{@const answer = session.answerIn(attempt, question.id)}
						<li>
							<button
								type="button"
								class="flex w-full items-center gap-3 px-3 py-2 text-left text-sm hover:bg-muted/50"
								onclick={() => go(question.id)}
							>
								{@render markIcon(marks[index])}
								<span class="min-w-0 flex-1">Question {index + 1}</span>
								<span class="text-xs text-muted-foreground tabular-nums">
									{answer?.status === 'graded'
										? `${answer.result.score} / ${answer.result.maxScore}`
										: markLabel[marks[index]]}
								</span>
							</button>
						</li>
					{/each}
				</ol>
			</section>
		{:else}
			{@const index = Math.max(
				0,
				questions.findIndex((question) => question.id === step)
			)}
			{@const question = questions[index]}
			{@const answer = session.answerIn(attempt, question.id)}
			{@const mark = session.markOf(answer)}
			{@const checked = mark !== 'open' && mark !== 'failed'}
			{@const error = session.errors[question.id]}
			{@const following = session.nextStep(question.id)}
			<!-- An attempt under review is read in order; the current one goes on to what is still open. -->
			{@const after = current ? following : (questions[index + 1]?.id ?? 'results')}
			{@const card = `${sheet.part.id}:${ordinal}:${question.id}`}
			{#key card}
				<QuestionCard
					{question}
					bind:values={
						() => session.valuesOf(attempt, question),
						(values) => session.setDraft(question, values)
					}
					grade={checked ? answer?.result : undefined}
					locked={checked || !current || session.busy === question.id}
					explained={explained.has(card)}
					seed={card}
					heading={`Question ${index + 1} of ${questions.length}`}
					outputId={output.id}
					projectId={output.projectId}
					{materials}
				/>
			{/key}
			{#if error?.limit}
				<div class="mt-4">
					<LimitNotice limit={error.limit} note="Check the answer again then." />
				</div>
			{:else if error}
				<p role="alert" class="mt-4 text-sm text-destructive">{error.message}</p>
			{:else if mark === 'failed'}
				<p role="alert" class="mt-4 text-sm text-muted-foreground">
					This answer could not be graded. Check it again.
				</p>
			{/if}
			<div class="mt-5 flex flex-wrap items-center gap-2 border-t pt-4">
				{#if checked || !current}
					<Button bind:ref={nextButton} onclick={() => go(after)}>
						{#if after === 'results'}
							<Flag />See results
						{:else}
							Next question<ArrowRight />
						{/if}
					</Button>
					{#if checked && !explained.has(card)}
						<Button variant="outline" onclick={() => explained.add(card)}>
							<Lightbulb />Explain answer
						</Button>
					{/if}
				{:else}
					<Button
						disabled={Boolean(session.busy) || !session.hasInput(attempt, question)}
						onclick={() => check(question)}
					>
						{session.busy === question.id
							? 'Checking…'
							: mark === 'failed'
								? 'Check again'
								: 'Check answer'}
					</Button>
					<Button
						variant="outline"
						disabled={Boolean(session.busy)}
						onclick={() => explain(question, card)}
					>
						<Lightbulb />Explain answer
					</Button>
					{#if following !== 'results'}
						<Button variant="ghost" class="ml-auto" onclick={() => go(following)}>
							Skip<ArrowRight />
						</Button>
					{/if}
				{/if}
			</div>
		{/if}
	</div>
{/if}
