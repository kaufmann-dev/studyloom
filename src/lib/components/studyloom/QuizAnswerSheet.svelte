<script lang="ts">
	import { SvelteSet } from 'svelte/reactivity';
	import { Lightbulb, Search } from '@lucide/svelte';
	import type { FieldValue, Material, StudyOutput } from '#lib/domain.js';
	import Button from '#lib/components/ui/button/button.svelte';
	import * as InputGroup from '#lib/components/ui/input-group/index.js';
	import { matches, searchTerms, searchText } from '#lib/study/answer-sheet.js';
	import type { QuizSession } from '#lib/study/quiz.svelte.js';
	import { plural } from '#lib/ui.js';
	import QuestionCard from './QuestionCard.svelte';

	/**
	 * The whole quiz solved, part by part: every question with its right answers in place and its
	 * worked explanation on request, found by the words of its text, options and answers. It reads
	 * the quiz only and asks the server nothing.
	 */
	let {
		session,
		output,
		materials
	}: { session: QuizSession; output: StudyOutput; materials: Material[] } = $props();

	const nothing: Record<string, FieldValue> = {};
	let query = $state('');
	/** The questions whose worked explanation is open, by id. */
	const explained = new SvelteSet<string>();
	let texts = $derived(
		new Map(session.questions.map((question) => [question.id, searchText(question)]))
	);
	let terms = $derived(searchTerms(query));
	let hits = $derived(
		new Set(
			session.questions
				.filter((question) => matches(texts.get(question.id) ?? '', terms))
				.map((question) => question.id)
		)
	);
	let total = $derived(session.questions.length);

	function toggle(id: string) {
		if (explained.has(id)) explained.delete(id);
		else explained.add(id);
	}
</script>

<div class="space-y-8">
	<div class="flex flex-wrap items-center gap-x-4 gap-y-2">
		<InputGroup.Root class="w-full sm:w-80">
			<InputGroup.Addon><Search /></InputGroup.Addon>
			<InputGroup.Input
				type="search"
				placeholder="Search questions and answers"
				aria-label="Search the answer sheet"
				bind:value={query}
			/>
		</InputGroup.Root>
		<p class="text-sm text-muted-foreground tabular-nums" aria-live="polite">
			{terms.length ? `${hits.size} of ${plural(total, 'question')}` : plural(total, 'question')}
		</p>
	</div>
	{#if terms.length && !hits.size}
		<p class="border border-dashed p-5 text-sm text-muted-foreground">
			No question contains “{query.trim()}”.
		</p>
	{/if}
	<!-- Every question is drawn once; a search only hides what it does not find. -->
	{#each session.sheets as sheet (sheet.part.id)}
		<section
			class="space-y-6"
			aria-label={sheet.heading}
			hidden={!sheet.part.questions.some((question) => hits.has(question.id))}
		>
			<h2 class="text-lg font-medium">{sheet.heading}</h2>
			<ol class="grid gap-10">
				{#each sheet.part.questions as question, index (question.id)}
					<li class="space-y-3" hidden={!hits.has(question.id)}>
						<QuestionCard
							{question}
							values={nothing}
							solved
							explained={explained.has(question.id)}
							seed={question.id}
							heading={`Question ${index + 1}`}
							outputId={output.id}
							projectId={output.projectId}
							{materials}
						/>
						{#if question.explanation}
							<Button variant="outline" size="sm" onclick={() => toggle(question.id)}>
								<Lightbulb />{explained.has(question.id) ? 'Hide explanation' : 'Explain answer'}
							</Button>
						{/if}
					</li>
				{/each}
			</ol>
		</section>
	{/each}
</div>
