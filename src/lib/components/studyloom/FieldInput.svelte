<script lang="ts">
	import { ArrowRight, Check, Minus, X } from '@lucide/svelte';
	import {
		misjudgedOptions,
		type FieldGrade,
		type FieldValue,
		type QuestionField
	} from '#lib/domain.js';
	import { renderInlineMarkdown } from '#lib/markdown.js';
	import Input from '#lib/components/ui/input/input.svelte';
	import * as NativeSelect from '#lib/components/ui/native-select/index.js';
	import Textarea from '#lib/components/ui/textarea/textarea.svelte';
	import Markdown from './Markdown.svelte';

	/**
	 * The input of one answer field. It is mounted into its place in a question's text, so the
	 * current value, lock and grade arrive as functions that are read where they are shown. A
	 * solved field, on the answer sheet, shows its right answer instead of taking one.
	 */
	let {
		field,
		label,
		value,
		onValue,
		locked,
		grade,
		unit = '',
		solved = false
	}: {
		field: QuestionField;
		/** The accessible name: what this field stands for in its sentence or table. */
		label: string;
		value: () => FieldValue | undefined;
		onValue: (next: FieldValue) => void;
		locked: () => boolean;
		grade: () => FieldGrade | undefined;
		/** A number field's unit, shown after the input unless the text around it says it. */
		unit?: string;
		/** Shows the right answer in place of the input, for the answer sheet. */
		solved?: boolean;
	} = $props();
	const uid = $props.id();
	let result = $derived(grade());
	let disabled = $derived(solved || locked());
	let text = $derived.by(() => {
		const current = value();
		return typeof current === 'string' ? current : '';
	});
	let chosen = $derived.by(() => {
		const current = value();
		return Array.isArray(current) ? current : [];
	});
	/** The options of a choice list the learner got wrong, which show their notes. */
	let misjudged = $derived(
		result && result.state !== 'pending' ? misjudgedOptions(field, value()) : []
	);
	/** Marks the right options: once graded, or on the answer sheet. */
	let marked = $derived(Boolean(result) || solved);
	const pick = (id: string, checked: boolean) =>
		onValue(checked ? [...chosen, id] : chosen.filter((item) => item !== id));
</script>

{#snippet mark()}
	{#if result && result.state !== 'pending'}
		{#if result.state === 'correct'}
			<Check class="inline size-4 shrink-0 text-primary" aria-label="Correct" />
		{:else}
			<X
				class="inline size-4 shrink-0 text-warning"
				aria-label={result.state === 'partial' ? 'Partly correct' : 'Not correct'}
			/>
		{/if}
	{/if}
{/snippet}

{#snippet options(multiple: boolean)}
	{#if field.type === 'select' || field.type === 'multiselect'}
		{const right = $derived(field.type === 'select' ? [field.correct] : field.correct)}
		<span role="group" aria-label={label} class="my-2 block space-y-2">
			{#each field.options as option (option.id)}
				{const picked = $derived(
					solved
						? right.includes(option.id)
						: multiple
							? chosen.includes(option.id)
							: text === option.id
				)}
				<label
					class={[
						'flex cursor-pointer items-start gap-3 border p-3 text-sm',
						marked && right.includes(option.id) && 'border-primary',
						marked && picked && !right.includes(option.id) && 'border-warning'
					]}
				>
					{#if multiple}
						<input
							type="checkbox"
							class="mt-0.5 size-4 shrink-0 accent-primary"
							checked={picked}
							{disabled}
							onchange={(event) => pick(option.id, event.currentTarget.checked)}
						/>
					{:else}
						<input
							type="radio"
							name={uid}
							class="mt-0.5 size-4 shrink-0 accent-primary"
							checked={picked}
							{disabled}
							onchange={() => onValue(option.id)}
						/>
					{/if}
					<span class="min-w-0 flex-1 leading-relaxed">
						<!-- eslint-disable-next-line svelte/no-at-html-tags -- sanitised by renderInlineMarkdown -->
						{@html renderInlineMarkdown(option.text)}
						{#if misjudged.includes(option.id) && option.why}
							<span class="mt-1 block text-xs text-muted-foreground">{option.why}</span>
						{/if}
					</span>
					{#if marked && right.includes(option.id)}
						<Check class="size-4 shrink-0 text-primary" aria-label="Right answer" />
					{:else if result && picked}
						<X class="size-4 shrink-0 text-warning" aria-label="Not correct" />
					{/if}
				</label>
			{/each}
		</span>
	{/if}
{/snippet}

{#snippet key(answer: string)}
	<span
		class="inline-flex max-w-full items-center gap-1 border border-primary/40 bg-primary/10 px-1.5 py-0.5 align-middle text-sm whitespace-normal dark:bg-primary/30 dark:text-primary-foreground"
	>
		<Check class="size-3.5 shrink-0 text-primary dark:text-primary-foreground" aria-hidden="true" />
		<span class="sr-only">Right answer:</span>
		{answer}
	</span>
{/snippet}

{#snippet expected()}
	{#if result && result.state !== 'correct' && result.state !== 'pending'}
		<span
			class="inline-flex items-center gap-1 text-xs whitespace-normal text-muted-foreground"
			data-expected
		>
			<ArrowRight class="size-3 shrink-0" aria-hidden="true" /><span class="sr-only">
				Expected:
			</span>{result.expected}
		</span>
	{/if}
{/snippet}

{#if solved && field.type === 'select' && field.display === 'dropdown'}
	{@render key(field.options.find((option) => option.id === field.correct)?.text ?? '')}
{:else if solved && field.type === 'toggle'}
	{#if field.correct}
		<Check class="inline size-4 align-middle text-primary" aria-label="Marked" />
	{:else}
		<Minus class="inline size-4 align-middle text-muted-foreground" aria-label="Not marked" />
	{/if}
{:else if solved && field.type === 'text'}
	<span class="inline-flex max-w-full flex-wrap items-center gap-1.5 align-middle">
		{@render key(field.accepted[0])}
		{#if field.accepted.length > 1}
			<span class="text-xs text-muted-foreground">
				also accepted: {field.accepted.slice(1).join('; ')}
			</span>
		{/if}
	</span>
{:else if solved && field.type === 'number'}
	<span class="inline-flex max-w-full flex-wrap items-center gap-1.5 align-middle">
		{@render key(
			field.tolerance > 0 ? `${field.correct} ± ${field.tolerance}` : String(field.correct)
		)}
		{#if unit}<span class="text-sm">{unit}</span>{/if}
	</span>
{:else if solved && field.type === 'essay'}
	<span class="my-2 block space-y-1 border-l-2 border-primary bg-primary/5 p-3">
		<span class="block text-xs font-semibold text-muted-foreground">Model answer</span>
		<Markdown text={field.modelAnswer} class="text-sm" />
	</span>
{:else if field.type === 'select' && field.display === 'radio'}
	{@render options(false)}
{:else if field.type === 'multiselect'}
	{@render options(true)}
{:else if field.type === 'select'}
	<span class="inline-flex max-w-full flex-wrap items-center gap-1.5 align-middle">
		<NativeSelect.Root
			size="sm"
			class="max-w-full"
			aria-label={label}
			value={text}
			{disabled}
			onchange={(event) => onValue(event.currentTarget.value)}
		>
			<NativeSelect.Option value="">Choose…</NativeSelect.Option>
			{#each field.options as option (option.id)}
				<NativeSelect.Option value={option.id}>{option.text}</NativeSelect.Option>
			{/each}
		</NativeSelect.Root>
		{@render mark()}
		{@render expected()}
	</span>
{:else if field.type === 'toggle'}
	<span class="inline-flex items-center gap-1.5 align-middle">
		<input
			type="checkbox"
			class="size-4 accent-primary"
			aria-label={label}
			checked={value() === true}
			{disabled}
			onchange={(event) => onValue(event.currentTarget.checked)}
		/>
		{@render mark()}
		{@render expected()}
	</span>
{:else if field.type === 'essay'}
	<span class="my-2 block space-y-2">
		<Textarea
			rows={4}
			aria-label={label}
			placeholder="Answer in your own words…"
			value={text}
			{disabled}
			oninput={(event) => onValue(event.currentTarget.value)}
		/>
		{#if result?.state === 'pending'}
			<span class="block text-xs text-muted-foreground">Waiting to be graded…</span>
		{:else if result}
			<span class="flex items-start gap-1.5 text-sm">
				{@render mark()}
				<span class="min-w-0 whitespace-pre-wrap">{result.feedback ?? ''}</span>
			</span>
		{/if}
	</span>
{:else}
	<span class="inline-flex max-w-full flex-wrap items-center gap-1.5 align-middle">
		<Input
			class={['h-8 py-1', field.type === 'number' ? 'w-28' : 'w-44']}
			inputmode={field.type === 'number' ? 'decimal' : undefined}
			autocomplete="off"
			aria-label={label}
			value={text}
			{disabled}
			oninput={(event) => onValue(event.currentTarget.value)}
		/>
		{#if unit}<span class="text-sm">{unit}</span>{/if}
		{@render mark()}
		{@render expected()}
	</span>
{/if}
