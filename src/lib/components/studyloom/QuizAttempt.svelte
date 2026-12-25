<script lang="ts">
	import { onDestroy, tick, untrack } from 'svelte';
	import {
		ArrowLeft,
		ArrowRight,
		Flag,
		ListChecks,
		ListOrdered,
		RotateCcw,
		Shuffle
	} from '@lucide/svelte';
	import type { Material, QuizAttempt, StudyOutput } from '#lib/domain.js';
	import Button from '#lib/components/ui/button/button.svelte';
	import * as Tabs from '#lib/components/ui/tabs/index.js';
	import { QuizSession, markLabel, type Mark, type Sheet } from '#lib/study/quiz.svelte.js';
	import { dateLabel, percent, plural } from '#lib/ui.js';
	import LimitNotice from './LimitNotice.svelte';
	import QuizAnswerSheet from './QuizAnswerSheet.svelte';
	import QuizMark from './QuizMark.svelte';
	import QuizPractice from './QuizPractice.svelte';
	import QuizQuestion from './QuizQuestion.svelte';

	/**
	 * A quiz, taken part by part or practised whole, question by question: each answer is checked
	 * as soon as it is given, and a part's score is its newest finished attempt. Its answer sheet
	 * shows every question solved.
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
	async function tryAgain(sheet: Sheet) {
		await session?.tryAgain(sheet);
		await tick();
		stage?.focus();
	}
	function selectMode(mode: string) {
		if (session && (mode === 'parts' || mode === 'practice' || mode === 'sheet'))
			session.mode = mode;
	}
</script>

{#snippet entry(item: Sheet, index: number)}
	{const selected = $derived(index === session!.partIndex)}
	{const finished = $derived(session!.newestFinished(item))}
	{const newest = $derived(session!.attemptsOf(item)[0])}
	<button
		type="button"
		class={[
			'flex w-full flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 rounded-md px-3 py-2 text-left text-sm hover:bg-muted focus-visible:-outline-offset-2',
			selected && 'bg-muted font-semibold'
		]}
		aria-current={selected ? 'step' : undefined}
		onclick={() => openPart(index)}
	>
		<span class="min-w-0 break-words">{item.label}</span>
		<span class="text-xs font-normal text-muted-foreground tabular-nums">
			{session!.checkedCount(item.part.questions, newest)} of {item.part.questions.length} checked{session!.grading(
				item
			)
				? ' · Grading…'
				: finished
					? ` · ${percent(session!.scoreOf(item.part.questions, finished))}`
					: ''}
		</span>
	</button>
{/snippet}

{#snippet byPart(session: QuizSession, sheet: Sheet)}
	{const sitting = $derived(session.partSitting(sheet))}
	{const { attempt, current } = $derived(sitting)}
	{const questions = $derived(sheet.part.questions)}
	{const step = $derived(session.stepOf(sitting))}
	{const allChecked = $derived(session.checkedCount(questions, attempt) === questions.length)}
	{const older = $derived(session.attemptsOf(sheet).filter((item) => item.id !== attempt?.id))}
	{#if session.sheets.length > 1}
		<div class="mb-6 space-y-3">
			<p class="text-sm">
				<span class="font-semibold">
					Overall: {percent(session.standing.score)}
				</span>
				<span class="text-muted-foreground">
					· newest finished score of each part · {session.standing.finished} of {plural(
						session.sheets.length,
						'part'
					)} finished
				</span>
			</p>
			<nav aria-label="Quiz parts">
				<ol class="max-h-96 space-y-0.5 overflow-y-auto rounded-lg bg-card p-2">
					{#each session.quiz.chapters as chapter, c (chapter.id)}
						{const entries = $derived(
							session.sheets
								.map((item, index) => ({ item, index }))
								.filter(({ item }) => item.chapter === c)
						)}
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
			<h2 class="pt-4 text-base font-semibold">{sheet.heading}</h2>
		</div>
	{/if}

	{#if !current || older.length}
		<div class="mb-5 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
			{#if !current && attempt}
				<p class="text-muted-foreground">
					Reviewing the attempt of {dateLabel(attempt.createdAt)}.
				</p>
				<Button variant="secondary" size="sm" onclick={() => session.viewAttempt(sheet, undefined)}>
					<ArrowLeft />Back to current attempt
				</Button>
			{:else}
				<details>
					<summary class="cursor-pointer text-muted-foreground hover:text-foreground">
						Previous attempts ({older.length})
					</summary>
					<div class="mt-3 flex flex-wrap gap-2">
						{#each older as item (item.id)}
							<Button
								variant="secondary"
								size="sm"
								onclick={() => session.viewAttempt(sheet, item.id)}
							>
								{dateLabel(item.createdAt)} · {session.finished(questions, item)
									? percent(session.scoreOf(questions, item))
									: `${session.checkedCount(questions, item)} of ${questions.length} checked`}
							</Button>
						{/each}
					</div>
				</details>
			{/if}
		</div>
	{/if}

	<div class="mb-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
		<ol class="flex flex-wrap gap-2" aria-label="Questions of this part">
			{#each questions as question, index (question.id)}
				{const mark = $derived(session.markOf(session.answerIn(attempt, question.id)))}
				{const label = $derived(`Question ${index + 1}, ${markLabel[mark]}`)}
				<li>
					<button
						type="button"
						class={[
							'flex size-8 items-center justify-center rounded-md border border-transparent text-xs font-medium tabular-nums pointer-coarse:size-11',
							mark === 'open' && 'bg-muted hover:bg-accent',
							mark === 'correct' && 'bg-success-tag text-success-tag-foreground',
							(mark === 'partial' || mark === 'incorrect') &&
								'bg-warning-tag text-warning-tag-foreground',
							mark === 'grading' && 'border-dashed border-muted-foreground',
							mark === 'failed' && 'border-dashed border-warning',
							step === question.id && 'outline-2 outline-offset-2 outline-ring'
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
							'flex h-8 items-center gap-1.5 rounded-md bg-muted px-2.5 text-xs font-medium hover:bg-accent pointer-coarse:h-11',
							step === 'results' && 'outline-2 outline-offset-2 outline-ring'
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
			{session.checkedCount(questions, attempt)} of {questions.length} checked · {percent(
				session.scoreOf(questions, attempt)
			)}{session.finished(questions, attempt) ? '' : ' so far'}
		</p>
	</div>

	<div bind:this={stage} tabindex="-1" class="scroll-mt-6">
		{#if step === 'results'}
			{const marks = $derived(
				questions.map((question) => session.markOf(session.answerIn(attempt, question.id)))
			)}
			{const count = $derived(
				(wanted: Mark[]) => marks.filter((mark) => wanted.includes(mark)).length
			)}
			{const tally = $derived([
				[count(['correct']), 'right'],
				[count(['partial']), 'partly right'],
				[count(['incorrect']), 'not quite'],
				[count(['grading']), 'being graded'],
				[count(['open', 'failed']), 'not checked']
			] as const)}
			<section class="space-y-5" aria-label="Results of this part">
				<div class="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-card p-4">
					<div>
						<p class="text-lg font-semibold">
							Part score: {percent(session.scoreOf(questions, attempt))}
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
								variant="soft"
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
				<ol class="-mx-3">
					{#each questions as question, index (question.id)}
						{const answer = $derived(session.answerIn(attempt, question.id))}
						<li>
							<button
								type="button"
								class="flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm hover:bg-muted focus-visible:-outline-offset-2"
								onclick={() => go(question.id)}
							>
								<QuizMark mark={marks[index]} />
								<span class="min-w-0 flex-1">Question {index + 1}</span>
								<span class="text-xs text-muted-foreground tabular-nums">
									{answer?.status === 'graded'
										? percent(answer.result.score)
										: markLabel[marks[index]]}
								</span>
							</button>
						</li>
					{/each}
				</ol>
			</section>
		{:else}
			<QuizQuestion
				{session}
				{sitting}
				question={questions.find((question) => question.id === step) ?? questions[0]}
				{output}
				{materials}
				onGo={go}
			/>
		{/if}
	</div>
{/snippet}

{#if session}
	<Tabs.Root bind:value={() => session.mode, selectMode}>
		<Tabs.List class="mb-6">
			<Tabs.Trigger value="parts"><ListOrdered class="max-sm:hidden" />By part</Tabs.Trigger>
			<Tabs.Trigger value="practice"><Shuffle class="max-sm:hidden" />Practice all</Tabs.Trigger>
			<Tabs.Trigger value="sheet"><ListChecks class="max-sm:hidden" />Answer sheet</Tabs.Trigger>
		</Tabs.List>
		<!-- Only the open view is drawn: each acts on what is on screen. -->
		<Tabs.Content value="parts">
			{#if session.mode === 'parts' && session.sheet}
				{@render byPart(session, session.sheet)}
			{/if}
		</Tabs.Content>
		<Tabs.Content value="practice">
			{#if session.mode === 'practice'}
				<QuizPractice {session} {output} {materials} />
			{/if}
		</Tabs.Content>
		<Tabs.Content value="sheet">
			{#if session.mode === 'sheet'}
				<QuizAnswerSheet {session} {output} {materials} />
			{/if}
		</Tabs.Content>
	</Tabs.Root>
{/if}
