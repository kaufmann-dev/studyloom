<script lang="ts">
	import { SvelteSet } from 'svelte/reactivity';
	import { Lightbulb, Pencil, Plus, Search, Trash2 } from '@lucide/svelte';
	import type { FieldValue, Material, Question, QuestionEdit, StudyOutput } from '#lib/domain.js';
	import Button from '#lib/components/ui/button/button.svelte';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import * as InputGroup from '#lib/components/ui/input-group/index.js';
	import { matches, searchTerms, searchText } from '#lib/study/answer-sheet.js';
	import type { QuizSession } from '#lib/study/quiz.svelte.js';
	import { plural } from '#lib/ui.js';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import QuestionCard from './QuestionCard.svelte';
	import QuestionForm from './QuestionForm.svelte';

	/**
	 * The whole quiz solved, part by part: every question with its right answers in place and its
	 * worked explanation on request, found by the words of its text, options and answers. Questions
	 * are added, corrected and removed here by hand.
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

	/** The question being written or corrected, with the part it belongs to. */
	let editing = $state.raw<{ partId: string; heading: string; question?: Question } | null>(null);
	let deleting = $state.raw<{ question: Question; label: string } | null>(null);

	async function save(question: QuestionEdit) {
		if (!editing) return;
		if (editing.question) await session.updateQuestion(editing.question.id, question);
		else await session.addQuestion(editing.partId, question);
		editing = null;
	}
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
						<div class="flex flex-wrap gap-2">
							{#if question.explanation}
								<Button variant="outline" size="sm" onclick={() => toggle(question.id)}>
									<Lightbulb />{explained.has(question.id) ? 'Hide explanation' : 'Explain answer'}
								</Button>
							{/if}
							<Button
								variant="ghost"
								size="sm"
								onclick={() =>
									(editing = { partId: sheet.part.id, heading: sheet.heading, question })}
							>
								<Pencil />Edit
							</Button>
							<Button
								variant="ghost"
								size="sm"
								disabled={sheet.part.questions.length === 1}
								title={sheet.part.questions.length === 1
									? 'A part keeps at least one question'
									: undefined}
								onclick={() =>
									(deleting = { question, label: `question ${index + 1} of ${sheet.heading}` })}
							>
								<Trash2 />Delete
							</Button>
						</div>
					</li>
				{/each}
			</ol>
			<Button
				variant="outline"
				size="sm"
				onclick={() => (editing = { partId: sheet.part.id, heading: sheet.heading })}
			>
				<Plus />Add question
			</Button>
		</section>
	{/each}
</div>

<Dialog.Root
	bind:open={
		() => editing !== null,
		(open) => {
			if (!open) editing = null;
		}
	}
>
	<Dialog.Content class="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-3xl">
		{#if editing}
			<Dialog.Header>
				<Dialog.Title>{editing.question ? 'Edit question' : 'Add a question'}</Dialog.Title>
				<Dialog.Description>
					{editing.heading}.
					{editing.question
						? 'Answers given to it are graded again; if you change its text, fields or options, they are removed instead.'
						: 'It is added at the end of this part.'}
				</Dialog.Description>
			</Dialog.Header>
			{#key editing}
				<QuestionForm
					question={editing.question}
					outputId={output.id}
					projectId={output.projectId}
					submitLabel={editing.question ? 'Save question' : 'Add question'}
					onSubmit={save}
					onCancel={() => (editing = null)}
				/>
			{/key}
		{/if}
	</Dialog.Content>
</Dialog.Root>
<ConfirmDialog
	bind:open={
		() => deleting !== null,
		(open) => {
			if (!open) deleting = null;
		}
	}
	title={`Delete ${deleting?.label ?? 'this question'}?`}
	description="The question and every answer given to it are removed permanently."
	onConfirm={() => (deleting ? session.deleteQuestion(deleting.question.id) : undefined)}
/>
