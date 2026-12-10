<script lang="ts">
	import { BookOpen, Check, LoaderCircle, Sparkles, X } from '@lucide/svelte';
	import { mount, unmount, untrack } from 'svelte';
	import type { Attachment } from 'svelte/attachments';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import {
		FIELD_PLACEHOLDER,
		type FieldValue,
		type Grade,
		type Material,
		type Question,
		mistakeNotes,
		shownUnit,
		shuffleOptions
	} from '#lib/domain.js';
	import { renderMarkdown } from '#lib/markdown.js';
	import { percent } from '#lib/ui.js';
	import Citations from './Citations.svelte';
	import FieldInput from './FieldInput.svelte';
	import Markdown from './Markdown.svelte';

	/**
	 * One question: its text with an input wherever a field is placed, and once it is graded the
	 * marks, notes and sources. The worked explanation shows whenever the learner asks for it,
	 * before or after the grade. Solved, on the answer sheet, it shows the right answers in place
	 * of inputs, and its sources.
	 */
	let {
		question,
		values = $bindable(),
		grade,
		locked = false,
		explained = false,
		solved = false,
		heading,
		outputId,
		projectId,
		materials = [],
		seed = Math.random().toString(36).slice(2),
		onChange
	}: {
		question: Question;
		/** What was entered, by field id. */
		values: Record<string, FieldValue>;
		grade?: Grade;
		locked?: boolean;
		/** Whether the learner asked for the worked explanation; it shows before or after a grade. */
		explained?: boolean;
		/** Shows the right answers in place of inputs, for the answer sheet. */
		solved?: boolean;
		heading: string;
		outputId: string;
		projectId: string;
		materials?: Material[];
		/** Orders the options; without one they appear in a new order each time a card is made. */
		seed?: string;
		onChange?: () => void;
	} = $props();

	// Options are shuffled, so the place of the right answer cannot be learned.
	let shown = $derived(shuffleOptions(question, seed));
	let html = $derived(renderMarkdown(question.body, { outputId }));
	/** The notes on fields answered wrong; choice lists show theirs beside their options. */
	let fieldNotes = $derived(
		grade ? mistakeNotes(question, values, grade).filter((note) => !note.optionId) : []
	);

	/** A field's name for assistive technology: its table row and column, or its position. */
	function fieldLabel(slot: HTMLElement, index: number) {
		const cell = slot.closest('td, th');
		const row = cell?.closest('tr');
		if (cell && row) {
			const first = row.cells[0] === cell ? '' : (row.cells[0]?.textContent?.trim() ?? '');
			const column = [...row.cells].indexOf(cell as HTMLTableCellElement);
			const header = cell.closest('table')?.tHead?.rows[0]?.cells[column]?.textContent?.trim();
			const name = [first, header].filter(Boolean).join(', ');
			if (name) return name;
		}
		return `Answer ${index + 1}`;
	}

	/**
	 * Puts an input where each `{{field}}` stands. The text is sanitised before this runs, so
	 * nothing the model wrote can create an input, and only this question's fields are replaced.
	 */
	function fields(rendered: string): Attachment<HTMLElement> {
		return (node) => {
			if (!rendered) return;
			const known = new Map(shown.fields.map((field) => [field.id, field]));
			const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
			const texts: Text[] = [];
			while (walker.nextNode()) texts.push(walker.currentNode as Text);
			const mounted: Record<string, unknown>[] = [];
			let index = 0;
			for (const text of texts) {
				if (text.parentElement?.closest('code, pre, .katex')) continue;
				const parts = text.data.split(FIELD_PLACEHOLDER);
				if (parts.length === 1) continue;
				// split() with one capture group alternates plain text and field ids.
				const pieces = parts.map((part, i) => {
					const field = i % 2 ? known.get(part) : undefined;
					if (i % 2 === 0) return document.createTextNode(part);
					if (!field) return document.createTextNode(`{{${part}}}`);
					const slot = document.createElement('span');
					slot.dataset.field = field.id;
					return slot;
				});
				text.replaceWith(...pieces);
				for (const slot of pieces) {
					if (!(slot instanceof HTMLElement)) continue;
					const field = known.get(slot.dataset.field!)!;
					const position = index++;
					mounted.push(
						untrack(() =>
							mount(FieldInput, {
								target: slot,
								props: {
									field,
									label: fieldLabel(slot, position),
									value: () => values[field.id],
									onValue: (next: FieldValue) => {
										values = { ...values, [field.id]: next };
										onChange?.();
									},
									locked: () => locked,
									grade: () => grade?.fields.find((item) => item.fieldId === field.id),
									unit: shownUnit(shown.body, field),
									solved
								}
							})
						)
					);
				}
			}
			return () => {
				for (const component of mounted) void unmount(component);
			};
		};
	}
</script>

<section class="space-y-3" aria-label={heading}>
	<div class="flex flex-wrap items-center gap-2">
		<h3 class="text-xs font-semibold text-muted-foreground">{heading}</h3>
		{#if question.sourceExercise}
			<Badge
				variant="outline"
				class="border-primary/40 bg-primary/10 font-normal text-primary dark:bg-primary/30 dark:text-primary-foreground"
			>
				<BookOpen aria-hidden="true" />From your sources
			</Badge>
		{:else}
			<Badge variant="outline" class="font-normal text-muted-foreground">
				<Sparkles aria-hidden="true" />New question
			</Badge>
		{/if}
	</div>
	<!-- A changed question, such as one edited on the answer sheet, is drawn anew: its fields
	are placed into fresh text, where their placeholders still stand. -->
	{#key shown}
		<div class="markdown [&_td]:align-middle" {@attach fields(html)}>
			<!-- eslint-disable-next-line svelte/no-at-html-tags -- sanitised by DOMPurify in renderMarkdown() -->
			{@html html}
		</div>
	{/key}
	{#if grade || explained || (solved && question.citations.length)}
		<div class="space-y-2 bg-muted p-4 text-sm">
			{#if grade}
				<p class="flex items-center gap-1.5 font-semibold">
					{#if grade.state === 'pending'}
						<LoaderCircle class="size-4 animate-spin text-muted-foreground" aria-hidden="true" />
						Being graded…
					{:else}
						{#if grade.state === 'correct'}
							<Check class="size-4 text-primary" aria-hidden="true" />
							<span class="text-primary">Correct</span>
						{:else}
							<X class="size-4 text-warning" aria-hidden="true" />
							<span class="text-warning">
								{grade.state === 'partial' ? 'Partly right' : 'Not quite'}
							</span>
							{#if grade.state === 'partial'}
								<span class="font-normal text-muted-foreground">· {percent(grade.score)}</span>
							{/if}
						{/if}
					{/if}
				</p>
				{#if fieldNotes.length}
					<ul class="space-y-1.5" aria-label="What was not right">
						{#each fieldNotes as note (note.fieldId)}
							<li class="flex items-start gap-1.5">
								<X class="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
								<span class="min-w-0">{note.text}</span>
							</li>
						{/each}
					</ul>
				{/if}
			{/if}
			{#if explained && question.explanation}
				<div class={['space-y-1.5', grade && 'border-t border-border pt-3']}>
					<p class="font-semibold">Explanation</p>
					<Markdown text={question.explanation} {outputId} />
				</div>
			{/if}
			<Citations {projectId} citations={question.citations} {materials} />
		</div>
	{/if}
</section>
