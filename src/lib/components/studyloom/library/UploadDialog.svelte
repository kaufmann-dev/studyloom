<script lang="ts">
	import { Upload } from '@lucide/svelte';
	import Button from '#lib/components/ui/button/button.svelte';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { Progress } from '#lib/components/ui/progress/index.js';
	import type { LibraryEntry } from '#lib/domain.js';
	import { api, errorText, plural } from '#lib/ui.js';
	import { refusedFile, sendChunks, uploadPercent, type PendingUpload } from '#lib/upload.js';

	let {
		parentId,
		onClose,
		onUploaded
	}: {
		parentId: string | null;
		onClose: () => void;
		/** Called once the whole selection is stored, with the number of files. */
		onUploaded: (count: number) => void | Promise<void>;
	} = $props();

	let input: HTMLInputElement | undefined;
	let queue = $state.raw<File[]>([]);
	// The file in flight; it survives a failure so the upload can resume or be discarded.
	let pending = $state.raw<PendingUpload | null>(null);
	/** Files of the selection the server refused, with the reasons. */
	let refused: string[] = [];
	let uploaded = $state(0);
	let busy = $state(false);
	let dragging = $state(false);
	let error = $state('');
	let total = $derived(uploaded + queue.length + (pending ? 1 : 0));
	let current = $derived(pending?.file ?? queue[0]);
	let percent = $derived(pending ? uploadPercent(pending) : 0);

	async function run() {
		busy = true;
		error = '';
		try {
			while (pending || queue.length) {
				if (!pending) {
					const [file, ...rest] = queue;
					try {
						const started = await api<{ entry: LibraryEntry; chunkSize: number }>(
							'/api/library/uploads',
							{
								body: {
									parentId,
									filename: file.name,
									mimeType: file.type || 'application/octet-stream',
									size: file.size
								}
							}
						);
						pending = {
							id: started.entry.id,
							file,
							chunkSize: started.chunkSize,
							nextSequence: 0
						};
					} catch (cause) {
						const reason = refusedFile(file, cause);
						if (!reason) throw cause;
						refused.push(reason);
					}
					queue = rest;
					continue;
				}
				const sent = await sendChunks(
					pending,
					(sequence) => `/api/library/${pending!.id}/chunks/${sequence}`,
					(next) => (pending = next)
				);
				await api(`/api/library/${sent.id}/complete`, { body: {} });
				pending = null;
				uploaded += 1;
			}
			if (refused.length) error = refused.join('\n');
			else await onUploaded(uploaded);
		} catch (cause) {
			error = errorText(cause);
		} finally {
			busy = false;
		}
	}
	/** Files stored before others were refused still have to show up in the list. */
	const close = () => (uploaded ? onUploaded(uploaded) : onClose());
	function choose(files: FileList | null | undefined) {
		if (busy || current || !files?.length) return;
		queue = [...files];
		refused = [];
		void run();
	}
	async function discard() {
		busy = true;
		error = '';
		try {
			if (pending) await api(`/api/library/${pending.id}`, { method: 'DELETE' });
			pending = null;
			queue = [];
			await onUploaded(uploaded);
		} catch (cause) {
			error = errorText(cause);
		} finally {
			busy = false;
		}
	}
</script>

<Dialog.Root
	bind:open={
		() => true,
		(open) => {
			// An unfinished upload must be resumed or discarded, never silently abandoned.
			if (!open && !busy && !current) void close();
		}
	}
>
	<Dialog.Content class="sm:max-w-lg" showCloseButton={!busy && !current}>
		<Dialog.Header>
			<Dialog.Title>Upload files</Dialog.Title>
			<Dialog.Description>
				Files are stored as they are and stay private to this workspace.
			</Dialog.Description>
		</Dialog.Header>
		{#if current}
			<div class="space-y-2">
				<p class="text-sm break-words">
					{current.name}
					{#if total > 1}
						<span class="text-muted-foreground">· file {uploaded + 1} of {total}</span>
					{/if}
				</p>
				<Progress value={percent} aria-label="Upload progress" />
				<p role="status" class="text-xs text-muted-foreground">
					{busy ? `Uploading… ${percent}%` : `Stopped at ${percent}%`}
				</p>
			</div>
		{:else}
			<input
				{@attach (element) => {
					input = element;
				}}
				type="file"
				multiple
				class="sr-only"
				tabindex="-1"
				aria-label="Choose files"
				onchange={(event) => choose(event.currentTarget.files)}
			/>
			<button
				type="button"
				disabled={busy}
				class={[
					'flex w-full flex-col items-center gap-2 border border-dashed px-6 py-10 text-center text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring',
					dragging ? 'border-primary-ink bg-accent' : 'hover:bg-muted/60'
				]}
				onclick={() => input?.click()}
				ondragover={(event) => {
					event.preventDefault();
					dragging = true;
				}}
				ondragleave={() => (dragging = false)}
				ondrop={(event) => {
					event.preventDefault();
					dragging = false;
					choose(event.dataTransfer?.files);
				}}
			>
				<Upload class="size-6 text-muted-foreground" />
				<span class="font-medium">
					{busy ? 'Preparing upload…' : 'Choose files or drop them here'}
				</span>
				<span class="text-xs text-muted-foreground">You can select several files at once.</span>
			</button>
		{/if}
		{#if error}
			<p role="alert" class="text-sm break-words whitespace-pre-line text-destructive">{error}</p>
		{/if}
		{#if uploaded && (current || error)}
			<p class="text-xs text-muted-foreground">{plural(uploaded, 'file')} already uploaded.</p>
		{/if}
		<Dialog.Footer>
			{#if current && !busy}
				<Button variant="destructive" onclick={discard}>Discard upload</Button>
				<Button onclick={run}>Resume upload</Button>
			{:else if !current}
				<Button variant="ghost" disabled={busy} onclick={close}>
					{uploaded ? 'Close' : 'Cancel'}
				</Button>
			{/if}
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
