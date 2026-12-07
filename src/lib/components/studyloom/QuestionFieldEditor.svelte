<script lang="ts">
	import { untrack } from 'svelte';
	import { Plus, Trash2, X } from '@lucide/svelte';
	import type { FormPath, SuperForm } from 'sveltekit-superforms';
	import type { QuestionEdit, QuestionField } from '#lib/domain.js';
	import Button from '#lib/components/ui/button/button.svelte';
	import { Checkbox } from '#lib/components/ui/checkbox/index.js';
	import * as Form from '#lib/components/ui/form/index.js';
	import Input from '#lib/components/ui/input/input.svelte';
	import * as NativeSelect from '#lib/components/ui/native-select/index.js';
	import * as RadioGroup from '#lib/components/ui/radio-group/index.js';
	import Textarea from '#lib/components/ui/textarea/textarea.svelte';
	import { FIELD_KINDS, kindOf, withOption, withoutOption } from '#lib/study/question-form.js';

	type Choice = Extract<QuestionField, { options: unknown }>;

	/** One answer field of the question form: its solution, notes and points, by its kind. */
	let {
		editor,
		index,
		removable,
		onRemove
	}: {
		editor: SuperForm<QuestionEdit>;
		index: number;
		/** A question keeps at least one field. */
		removable: boolean;
		onRemove: () => void;
	} = $props();
	const form = untrack(() => editor.form);
	let field = $derived($form.fields[index]);
	const path = (rest: string) => `fields[${index}].${rest}` as FormPath<QuestionEdit>;

	/** Puts the changed field in its place. */
	function change(next: QuestionField) {
		$form.fields = $form.fields.map((item, i) => (i === index ? next : item));
	}
	function changeOption(choice: Choice, at: number, patch: { text?: string; why?: string }) {
		change({
			...choice,
			options: choice.options.map((option, i) => (i === at ? { ...option, ...patch } : option))
		});
	}
</script>

{#snippet option(choice: Choice, item: Choice['options'][number], at: number)}
	{@const noted = !(choice.type === 'select' && choice.display === 'dropdown')}
	<li class="flex items-start gap-3">
		<div class="flex h-9 items-center">
			{#if choice.type === 'select'}
				<RadioGroup.Item value={item.id} aria-label={`Option ${at + 1} is the right answer`} />
			{:else}
				<Checkbox
					aria-label={`Option ${at + 1} is right`}
					checked={choice.correct.includes(item.id)}
					onCheckedChange={(checked) =>
						change({
							...choice,
							correct: checked
								? [...choice.correct, item.id]
								: choice.correct.filter((id) => id !== item.id)
						})}
				/>
			{/if}
		</div>
		<div class={['grid min-w-0 flex-1 gap-2', noted && 'sm:grid-cols-2']}>
			<Form.Field form={editor} name={path(`options[${at}].text`)}>
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label class="sr-only">Option {at + 1}</Form.Label>
						<Input
							{...props}
							placeholder={`Option ${at + 1}`}
							bind:value={() => item.text, (text) => changeOption(choice, at, { text })}
						/>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
			{#if noted}
				<Form.Field form={editor} name={path(`options[${at}].why`)}>
					<Form.Control>
						{#snippet children({ props })}
							<Form.Label class="sr-only">Note on option {at + 1}</Form.Label>
							<Input
								{...props}
								placeholder="Why it is right or wrong (optional)"
								bind:value={() => item.why, (why) => changeOption(choice, at, { why })}
							/>
						{/snippet}
					</Form.Control>
					<Form.FieldErrors />
				</Form.Field>
			{/if}
		</div>
		<Button
			variant="ghost"
			size="icon-sm"
			class="mt-1"
			aria-label={`Remove option ${at + 1}`}
			title="Remove option"
			disabled={choice.options.length <= 2}
			onclick={() => change(withoutOption(choice, item.id))}
		>
			<X />
		</Button>
	</li>
{/snippet}

{#snippet note(placeholder: string)}
	{#if field.type !== 'multiselect' && field.type !== 'essay'}
		{@const noted = field}
		<Form.Field form={editor} name={path('why')}>
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>
						Note <span class="font-normal text-muted-foreground">(optional)</span>
					</Form.Label>
					<Input
						{...props}
						{placeholder}
						bind:value={() => noted.why, (why) => change({ ...noted, why })}
					/>
				{/snippet}
			</Form.Control>
			<Form.FieldErrors />
		</Form.Field>
	{/if}
{/snippet}

<section class="space-y-4 border p-4" aria-label={`Answer field ${field.id}`}>
	<div class="flex flex-wrap items-center gap-x-3 gap-y-2">
		<code class="bg-muted px-1.5 py-0.5 text-xs">{'{{' + field.id + '}}'}</code>
		<span class="text-sm font-medium">{FIELD_KINDS[kindOf(field)]}</span>
		<div class="ml-auto flex items-center gap-2">
			<Form.Field
				form={editor}
				name={path('points')}
				class="flex flex-wrap items-center gap-2 space-y-0"
			>
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label class="font-normal">Points</Form.Label>
						<Input
							{...props}
							type="number"
							min="0.5"
							max="10"
							step="0.5"
							class="h-8 w-20"
							bind:value={() => field.points, (points) => change({ ...field, points })}
						/>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
			<Button
				variant="ghost"
				size="icon-sm"
				aria-label={`Remove field ${field.id}`}
				title={removable ? 'Remove field' : 'A question keeps at least one answer field'}
				disabled={!removable}
				onclick={onRemove}
			>
				<Trash2 />
			</Button>
		</div>
	</div>

	{#if field.type === 'select'}
		{@const choice = field}
		<Form.Field form={editor} name={path('display')} class="max-w-56">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>Show as</Form.Label>
					<NativeSelect.Root
						{...props}
						value={choice.display}
						onchange={(event) =>
							change({
								...choice,
								display: event.currentTarget.value === 'dropdown' ? 'dropdown' : 'radio'
							})}
					>
						<NativeSelect.Option value="radio">A list to choose from</NativeSelect.Option>
						<NativeSelect.Option value="dropdown">A dropdown</NativeSelect.Option>
					</NativeSelect.Root>
				{/snippet}
			</Form.Control>
		</Form.Field>
		<Form.Fieldset form={editor} name={path('options')} class="space-y-2">
			<Form.Legend class="text-sm">Options · mark the right one</Form.Legend>
			<RadioGroup.Root
				value={choice.correct}
				onValueChange={(correct) => change({ ...choice, correct })}
				class="gap-2"
			>
				<ol class="space-y-2">
					{#each choice.options as item, at (item.id)}
						{@render option(choice, item, at)}
					{/each}
				</ol>
			</RadioGroup.Root>
			<Form.FieldErrors />
			<Button type="button" variant="outline" size="sm" onclick={() => change(withOption(choice))}>
				<Plus />Add option
			</Button>
		</Form.Fieldset>
		{#if choice.display === 'dropdown'}
			{@render note('Why the right option is right')}
		{/if}
	{:else if field.type === 'multiselect'}
		{@const choice = field}
		<Form.Fieldset form={editor} name={path('options')} class="space-y-2">
			<Form.Legend class="text-sm">Options · tick every right one</Form.Legend>
			<ol class="space-y-2">
				{#each choice.options as item, at (item.id)}
					{@render option(choice, item, at)}
				{/each}
			</ol>
			<Form.FieldErrors />
			<Button type="button" variant="outline" size="sm" onclick={() => change(withOption(choice))}>
				<Plus />Add option
			</Button>
		</Form.Fieldset>
	{:else if field.type === 'toggle'}
		{@const mark = field}
		<Form.Field form={editor} name={path('correct')}>
			<Form.Control>
				{#snippet children({ props })}
					<div class="flex items-center gap-2">
						<Checkbox
							{...props}
							checked={mark.correct}
							onCheckedChange={(correct) => change({ ...mark, correct })}
						/>
						<Form.Label class="font-normal">Marked is right</Form.Label>
					</div>
				{/snippet}
			</Form.Control>
		</Form.Field>
		{@render note('Why it is marked or not')}
	{:else if field.type === 'text'}
		{@const text = field}
		<Form.Field form={editor} name={path('accepted')}>
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>Accepted answers, one per line</Form.Label>
					<Textarea
						{...props}
						rows={3}
						bind:value={
							() => text.accepted.join('\n'),
							(value) => change({ ...text, accepted: value.split('\n') })
						}
					/>
				{/snippet}
			</Form.Control>
			<Form.Description>Compared without case and outer spaces.</Form.Description>
			<Form.FieldErrors />
		</Form.Field>
		{@render note('Why this is the answer')}
	{:else if field.type === 'number'}
		{@const number = field}
		<div class="grid gap-3 sm:grid-cols-3">
			<Form.Field form={editor} name={path('correct')}>
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Right number</Form.Label>
						<Input
							{...props}
							type="number"
							step="any"
							bind:value={() => number.correct, (correct) => change({ ...number, correct })}
						/>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
			<Form.Field form={editor} name={path('tolerance')}>
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Tolerance (±)</Form.Label>
						<Input
							{...props}
							type="number"
							min="0"
							step="any"
							bind:value={() => number.tolerance, (tolerance) => change({ ...number, tolerance })}
						/>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
			<Form.Field form={editor} name={path('unit')}>
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>
							Unit <span class="font-normal text-muted-foreground">(optional)</span>
						</Form.Label>
						<Input
							{...props}
							bind:value={
								() => number.unit ?? '',
								(unit) => change({ ...number, unit: unit.trim() ? unit : undefined })
							}
						/>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
		</div>
		{@render note('How the number is worked out')}
	{:else if field.type === 'essay'}
		{@const essay = field}
		<Form.Field form={editor} name={path('modelAnswer')}>
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>Model answer</Form.Label>
					<Textarea
						{...props}
						rows={4}
						bind:value={() => essay.modelAnswer, (modelAnswer) => change({ ...essay, modelAnswer })}
					/>
				{/snippet}
			</Form.Control>
			<Form.FieldErrors />
		</Form.Field>
		<Form.Field form={editor} name={path('rubric')}>
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>
						Grading criteria <span class="font-normal text-muted-foreground">(optional)</span>
					</Form.Label>
					<Textarea
						{...props}
						rows={3}
						bind:value={() => essay.rubric, (rubric) => change({ ...essay, rubric })}
					/>
				{/snippet}
			</Form.Control>
			<Form.Description>
				What a full answer must contain; Claude grades against it.
			</Form.Description>
			<Form.FieldErrors />
		</Form.Field>
	{/if}
</section>
