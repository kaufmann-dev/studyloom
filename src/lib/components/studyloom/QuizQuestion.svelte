<script lang="ts">
	import { tick } from 'svelte';
	import { ArrowRight, Flag, Lightbulb } from '@lucide/svelte';
	import type { Material, Question, StudyOutput } from '#lib/domain.js';
	import Button from '#lib/components/ui/button/button.svelte';
	import type { QuizSession, Sitting } from '#lib/study/quiz.svelte.js';
	import LimitNotice from './LimitNotice.svelte';
	import QuestionCard from './QuestionCard.svelte';

	/** One question of the sitting on screen: its card, its check or explanation, and the way on. */
	let {
		session,
		sitting,
		question,
		context = '',
		resultsLabel = 'See results',
		output,
		materials,
		onGo
	}: {
		session: QuizSession;
		sitting: Sitting;
		question: Question;
		/** Where the question comes from, after its number. */
		context?: string;
		resultsLabel?: string;
		output: StudyOutput;
		materials: Material[];
		onGo: (step: string) => void;
	} = $props();

	let nextButton = $state<HTMLButtonElement | null>(null);
	let index = $derived(sitting.questions.indexOf(question));
	let answer = $derived(session.answerIn(sitting.attempt, question.id));
	let mark = $derived(session.markOf(answer));
	let checked = $derived(mark !== 'open' && mark !== 'failed');
	let error = $derived(session.errors[question.id]);
	let following = $derived(session.nextStep(question.id));
	// An attempt under review is read in order; the current one goes on to what is still open.
	let after = $derived(
		sitting.current ? following : (sitting.questions[index + 1]?.id ?? 'results')
	);
	let card = $derived(`${sitting.seed}:${question.id}`);

	async function check(reveal = false) {
		const done = reveal ? await session.reveal(question) : await session.check(question);
		if (!done) return;
		await tick();
		nextButton?.focus();
	}
	/** Reveals the answers without one given, for no points, with the worked explanation. */
	function explain() {
		session.explained.add(card);
		void check(true);
	}
</script>

{#key card}
	<QuestionCard
		{question}
		bind:values={
			() => session.valuesOf(sitting.attempt, question),
			(values) => session.setDraft(question, values)
		}
		grade={checked ? answer?.result : undefined}
		locked={checked || !sitting.current || session.busy === question.id}
		explained={session.explained.has(card)}
		seed={card}
		heading={[`Question ${index + 1} of ${sitting.questions.length}`, context]
			.filter(Boolean)
			.join(' · ')}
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
	{#if checked || !sitting.current}
		<Button bind:ref={nextButton} onclick={() => onGo(after)}>
			{#if after === 'results'}
				<Flag />{resultsLabel}
			{:else}
				Next question<ArrowRight />
			{/if}
		</Button>
		{#if checked && !session.explained.has(card)}
			<Button variant="outline" onclick={() => session.explained.add(card)}>
				<Lightbulb />Explain answer
			</Button>
		{/if}
	{:else}
		<Button
			disabled={Boolean(session.busy) || !session.hasInput(sitting.attempt, question)}
			onclick={() => check()}
		>
			{session.busy === question.id
				? 'Checking…'
				: mark === 'failed'
					? 'Check again'
					: 'Check answer'}
		</Button>
		<Button variant="outline" disabled={Boolean(session.busy)} onclick={explain}>
			<Lightbulb />Explain answer
		</Button>
		{#if following !== 'results'}
			<Button variant="ghost" class="ml-auto" onclick={() => onGo(following)}>
				Skip<ArrowRight />
			</Button>
		{/if}
	{/if}
</div>
