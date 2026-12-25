<script lang="ts">
	import { untrack } from 'svelte';
	import { Plus } from '@lucide/svelte';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod, zodClient } from 'sveltekit-superforms/adapters/zod4';
	import { questionEditSchema, type Question, type QuestionEdit } from '#lib/domain.js';
	import Button from '#lib/components/ui/button/button.svelte';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import * as Form from '#lib/components/ui/form/index.js';
	import * as Tabs from '#lib/components/ui/tabs/index.js';
	import Textarea from '#lib/components/ui/textarea/textarea.svelte';
	import {
		FIELD_KINDS,
		blankQuestion,
		tidyQuestion,
		withField,
		withoutField,
		type FieldKind
	} from '#lib/study/question-form.js';
	import { errorText } from '#lib/ui.js';
	import QuestionCard from './QuestionCard.svelte';
	import QuestionFieldEditor from './QuestionFieldEditor.svelte';

	/**
	 * Writes a quiz question by hand, or corrects one: its Markdown text with a placeholder for each
	 * answer field, the fields with their solutions and notes, and the worked explanation. The
	 * preview shows it as the answer sheet will.
	 */
	let {
		question,
		outputId,
		projectId,
		submitLabel,
		onSubmit,
		onCancel
	}: {
		/** The question to correct; without one a new question is written. */
		question?: Question;
		outputId: string;
		projectId: string;
		submitLabel: string;
		onSubmit: (question: QuestionEdit) => Promise<void>;
		onCancel: () => void;
	} = $props();
	const uid = $props.id();
	const editor = superForm(
		defaults(
			untrack(() =>
				question
					? { body: question.body, fields: question.fields, explanation: question.explanation }
					: blankQuestion()
			),
			zod(questionEditSchema)
		),
		{
			validators: zodClient(questionEditSchema),
			SPA: true,
			dataType: 'json',
			id: uid
		}
	);
	const { form } = editor;
	let tab = $state('edit');
	let busy = $state(false);
	let error = $state('');
	/** The question as it would be saved, or why it cannot be. */
	let preview = $derived(
		tab === 'preview' ? questionEditSchema.safeParse(tidyQuestion($form)) : undefined
	);

	async function save(event: SubmitEvent) {
		event.preventDefault();
		if (busy) return;
		$form = tidyQuestion($form);
		if (!(await editor.validateForm({ update: true })).valid) {
			tab = 'edit';
			return;
		}
		busy = true;
		error = '';
		try {
			await onSubmit(questionEditSchema.parse($form));
		} catch (cause) {
			error = errorText(cause);
		} finally {
			busy = false;
		}
	}
</script>

<form onsubmit={save} class="space-y-5" novalidate>
	<Tabs.Root bind:value={tab}>
		<Tabs.List>
			<Tabs.Trigger type="button" value="edit">Edit</Tabs.Trigger>
			<Tabs.Trigger type="button" value="preview">Preview</Tabs.Trigger>
		</Tabs.List>
		<Tabs.Content value="edit" class="space-y-5 pt-3">
			<Form.Field form={editor} name="body">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Question</Form.Label>
						<Textarea {...props} rows={6} class="font-mono text-sm" bind:value={$form.body} />
					{/snippet}
				</Form.Control>
				<Form.Description>
					Markdown with formulas and tables; each {'{{id}}'} places its answer field.
				</Form.Description>
				<Form.FieldErrors />
			</Form.Field>
			<Form.Fieldset form={editor} name="fields" class="space-y-3">
				<Form.Legend>Answer fields</Form.Legend>
				<ol class="space-y-3">
					{#each $form.fields as field, index (field.id)}
						<li>
							<QuestionFieldEditor
								{editor}
								{index}
								removable={$form.fields.length > 1}
								onRemove={() => ($form = withoutField($form, field.id))}
							/>
						</li>
					{/each}
				</ol>
				<div class="flex flex-wrap items-center gap-2">
					<span class="text-sm text-muted-foreground">Add:</span>
					{#each Object.entries(FIELD_KINDS) as [kind, label] (kind)}
						<Button
							type="button"
							variant="soft"
							size="sm"
							onclick={() => ($form = withField($form, kind as FieldKind))}
						>
							<Plus />{label}
						</Button>
					{/each}
				</div>
				<Form.FieldErrors />
			</Form.Fieldset>
			<Form.Field form={editor} name="explanation">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Explanation</Form.Label>
						<Textarea
							{...props}
							rows={6}
							class="font-mono text-sm"
							bind:value={$form.explanation}
						/>
					{/snippet}
				</Form.Control>
				<Form.Description>
					Markdown: the worked solution, step by step, shown when asked for.
				</Form.Description>
				<Form.FieldErrors />
			</Form.Field>
		</Tabs.Content>
		<Tabs.Content value="preview" class="pt-3">
			{#if preview?.success}
				<QuestionCard
					question={{ id: 'preview', ...preview.data, citations: [] }}
					values={{}}
					solved
					explained
					heading="Preview"
					{outputId}
					{projectId}
				/>
			{:else if preview}
				<div class="space-y-2 text-sm">
					<p class="font-medium">Fix these first:</p>
					<ul class="list-disc space-y-1 pl-5">
						{#each [...new Set(preview.error.issues.map((issue) => issue.message))] as message (message)}
							<li>{message}</li>
						{/each}
					</ul>
				</div>
			{/if}
		</Tabs.Content>
	</Tabs.Root>
	{#if error}<p role="alert" class="text-sm text-destructive">{error}</p>{/if}
	<Dialog.Footer>
		<Button type="button" variant="secondary" onclick={onCancel}>Cancel</Button>
		<Button type="submit" disabled={busy}>{busy ? 'Saving…' : submitLabel}</Button>
	</Dialog.Footer>
</form>
