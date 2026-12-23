<script lang="ts">
	import { tick } from 'svelte';
	import { Check, LoaderCircle, RotateCcw, Shuffle } from '@lucide/svelte';
	import type { Material, Question, QuizAttempt, StudyOutput } from '#lib/domain.js';
	import Button from '#lib/components/ui/button/button.svelte';
	import { Progress } from '#lib/components/ui/progress/index.js';
	import { markLabel, type Mark, type QuizSession } from '#lib/study/quiz.svelte.js';
	import { percent, plural } from '#lib/ui.js';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import QuizMark from './QuizMark.svelte';
	import QuizQuestion from './QuizQuestion.svelte';

	/**
	 * The whole quiz in rounds: the first asks every question in a random order, each later one
	 * asks again, in a new order, what the round before did not get fully right, until every
	 * question is right.
	 */
	let {
		session,
		output,
		materials
	}: { session: QuizSession; output: StudyOutput; materials: Material[] } = $props();

	/** The question or results on screen, focused when they change so the page scrolls to them. */
	let stage = $state<HTMLElement>();
	let confirmingRestart = $state(false);
	let total = $derived(session.questions.length);
	let error = $derived(session.errors.practice);

	async function go(step: string) {
		session.show(step);
		await tick();
		stage?.focus();
	}
	async function practise(round: 'start' | 'next') {
		await session.practise(round);
		await tick();
		stage?.focus();
	}
	const rightIn = (round: QuizAttempt) =>
		round.answers.filter((answer) => session.markOf(answer) === 'correct').length;
</script>

{#snippet results(items: { question: Question; index: number; mark: Mark }[])}
	<ol class="divide-y border">
		{#each items as { question, index, mark } (question.id)}
			{const answer = $derived(session.answerIn(session.round, question.id))}
			<li>
				<button
					type="button"
					class="flex w-full items-center gap-3 px-3 py-2 text-left text-sm hover:bg-muted/50"
					onclick={() => go(question.id)}
				>
					<QuizMark {mark} />
					<span class="min-w-0 flex-1 truncate">
						Question {index + 1}
						<span class="text-muted-foreground">· {session.sheetOf(question)?.heading}</span>
					</span>
					<span class="shrink-0 text-xs text-muted-foreground tabular-nums">
						{answer?.status === 'graded' ? percent(answer.result.score) : markLabel[mark]}
					</span>
				</button>
			</li>
		{/each}
	</ol>
{/snippet}

{#if !session.round || !session.sitting}
	<div class="max-w-prose space-y-4">
		<p class="text-sm text-muted-foreground">
			Every question of the quiz, from all chapters, in random order. Whatever you don't get fully
			right comes back in the next round, until you have every question right.
		</p>
		<Button disabled={Boolean(session.busy)} onclick={() => practise('start')}>
			<Shuffle />Start practice · {plural(total, 'question')}
		</Button>
		{#if error}
			<p role="alert" class="text-sm text-destructive">{error.message}</p>
		{/if}
	</div>
{:else}
	{const round = $derived(session.round)}
	{const sitting = $derived(session.sitting)}
	{const questions = $derived(sitting.questions)}
	{const marks = $derived(
		questions.map((question) => session.markOf(session.answerIn(round, question.id)))
	)}
	{const step = $derived(session.stepOf(sitting))}
	{const number = $derived(session.rounds.length)}
	<div class="mb-6 space-y-3">
		<div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
			<p class="text-sm">
				<span class="font-semibold">Round {number}</span>
				<span class="text-muted-foreground tabular-nums">
					· {session.checkedCount(questions, round)} of {questions.length} checked
				</span>
			</p>
			<div class="flex items-center gap-3">
				<span class="text-sm text-muted-foreground tabular-nums">
					{session.rightCount} of {total} right
				</span>
				<Progress
					value={session.rightCount}
					max={total}
					class="w-28"
					aria-label="Questions right"
				/>
				<Button variant="ghost" size="sm" onclick={() => (confirmingRestart = true)}>
					<RotateCcw />Start over
				</Button>
			</div>
		</div>
		<!-- One segment per question of the round; the line above says the same in words. Long
		rounds drop the gaps so the strip fits any width. -->
		<ol
			class={['flex h-3 items-center overflow-hidden', questions.length <= 80 && 'gap-px']}
			aria-hidden="true"
		>
			{#each questions as question, index (question.id)}
				{const mark = $derived(marks[index])}
				<li
					class={[
						'min-w-0 flex-1 transition-all',
						step === question.id ? 'h-3' : 'h-1.5',
						mark === 'correct' && 'bg-primary',
						(mark === 'partial' || mark === 'incorrect') && 'bg-warning',
						mark === 'grading' && 'animate-pulse bg-muted-foreground/40',
						mark === 'failed' && 'bg-warning/40',
						mark === 'open' &&
							(step === question.id ? 'bg-foreground/60' : 'bg-muted-foreground/20')
					]}
				></li>
			{/each}
		</ol>
	</div>

	<div bind:this={stage} tabindex="-1" class="scroll-mt-6 outline-none">
		{#if step === 'results'}
			{const items = $derived(
				questions.map((question, index) => ({
					question,
					index,
					mark: marks[index]
				}))
			)}
			{const missed = $derived(items.filter((item) => item.mark !== 'correct'))}
			{const right = $derived(items.filter((item) => item.mark === 'correct'))}
			{const grading = $derived(marks.filter((mark) => mark === 'grading').length)}
			{const finished = $derived(session.finished(questions, round))}
			{const done = $derived(session.rightCount === total)}
			<section class="space-y-5" aria-label="Results of this round">
				<div
					class="flex flex-wrap items-center justify-between gap-3 border-l-2 border-primary-ink bg-muted p-4"
				>
					<div>
						{#if done}
							<p class="flex items-center gap-2 text-lg font-semibold">
								<Check class="size-5 text-primary-ink" aria-hidden="true" />All {total} questions right
							</p>
							<p class="mt-1 text-sm text-muted-foreground tabular-nums">
								{session.rounds
									.map(
										(item, index) =>
											`Round ${index + 1}: ${rightIn(item)} of ${item.questionIds.length}`
									)
									.join(' · ')}
							</p>
						{:else}
							<p class="text-lg font-semibold">
								Round {number}: {right.length} of {questions.length} right
							</p>
							<p class="mt-1 text-sm text-muted-foreground tabular-nums">
								{number > 1
									? `${session.rightCount} of ${total} questions right overall · `
									: ''}{plural(total - session.rightCount, 'question')} to go
							</p>
						{/if}
						{#if grading}
							<p class="mt-1 flex items-center gap-1.5 text-sm text-muted-foreground">
								<LoaderCircle class="size-4 animate-spin" aria-hidden="true" />
								{grading === 1 ? '1 written answer is' : `${grading} written answers are`} being graded…
							</p>
						{/if}
					</div>
					{#if done}
						<Button
							variant="outline"
							disabled={Boolean(session.busy)}
							onclick={() => practise('start')}
						>
							<RotateCcw />Practice again
						</Button>
					{:else}
						<Button disabled={Boolean(session.busy) || !finished} onclick={() => practise('next')}>
							<Shuffle />Start round {number + 1}{finished
								? ` · ${plural(total - session.rightCount, 'question')}`
								: ''}
						</Button>
					{/if}
				</div>
				{#if error}
					<p role="alert" class="text-sm text-destructive">{error.message}</p>
				{/if}
				{#if missed.length}
					<div class="space-y-2">
						<h3 class="text-sm font-medium">Not right yet ({missed.length})</h3>
						{@render results(missed)}
					</div>
				{/if}
				{#if right.length}
					<details open={!missed.length}>
						<summary class="cursor-pointer text-sm font-medium">
							Right this round ({right.length})
						</summary>
						<div class="mt-2">{@render results(right)}</div>
					</details>
				{/if}
			</section>
		{:else}
			{const question = $derived(questions.find((item) => item.id === step) ?? questions[0])}
			<QuizQuestion
				{session}
				{sitting}
				{question}
				context={session.sheetOf(question)?.heading}
				resultsLabel="See round results"
				{output}
				{materials}
				onGo={go}
			/>
			{#if error}
				<p role="alert" class="mt-4 text-sm text-destructive">{error.message}</p>
			{/if}
		{/if}
	</div>
{/if}

<ConfirmDialog
	bind:open={confirmingRestart}
	title="Start the practice over?"
	description="Every question of the quiz comes back, in a new order."
	confirmLabel="Start over"
	onConfirm={() => practise('start')}
/>
