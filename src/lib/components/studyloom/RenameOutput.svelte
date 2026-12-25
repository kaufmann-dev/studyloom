<script lang="ts">
	import { untrack } from 'svelte';
	import { Pencil } from '@lucide/svelte';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod, zodClient } from 'sveltekit-superforms/adapters/zod4';
	import { outputPatchInput } from '#lib/domain.js';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import * as Form from '#lib/components/ui/form/index.js';
	import Input from '#lib/components/ui/input/input.svelte';
	import Button from '#lib/components/ui/button/button.svelte';
	import { api, errorText } from '#lib/ui.js';

	/** Renames a generated study tool. */
	let {
		outputId,
		title,
		onSaved
	}: { outputId: string; title: string; onSaved: () => void | Promise<void> } = $props();
	const editor = superForm(
		defaults(
			untrack(() => ({ title })),
			zod(outputPatchInput)
		),
		{
			validators: zodClient(outputPatchInput),
			SPA: true,
			id: untrack(() => `rename-output-${outputId}`)
		}
	);
	const { form } = editor;
	let open = $state(false);
	let busy = $state(false);
	let error = $state('');

	function show() {
		editor.reset({ data: { title } });
		error = '';
		open = true;
	}
	async function save(event: SubmitEvent) {
		event.preventDefault();
		if (busy || !(await editor.validateForm({ update: true })).valid) return;
		busy = true;
		error = '';
		try {
			await api(`/api/outputs/${outputId}`, { method: 'PATCH', body: $form });
			await onSaved();
			open = false;
		} catch (cause) {
			error = errorText(cause);
		} finally {
			busy = false;
		}
	}
</script>

<Button
	variant="ghost"
	size="icon-sm"
	class="shrink-0"
	aria-label="Rename"
	title="Rename"
	onclick={show}
>
	<Pencil />
</Button>
<Dialog.Root bind:open>
	<Dialog.Content class="sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>Rename</Dialog.Title>
		</Dialog.Header>
		<form onsubmit={save} class="space-y-4" novalidate>
			<Form.Field form={editor} name="title">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Title</Form.Label>
						<Input {...props} bind:value={$form.title} autocomplete="off" />
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
			{#if error}<p role="alert" class="text-sm text-destructive">{error}</p>{/if}
			<Dialog.Footer>
				<Button type="button" variant="secondary" onclick={() => (open = false)}>Cancel</Button>
				<Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
