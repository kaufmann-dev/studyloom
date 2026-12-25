<script lang="ts">
	import { RefreshCw, Upload } from '@lucide/svelte';
	import Button from '#lib/components/ui/button/button.svelte';
	import { api, errorText, plural } from '#lib/ui.js';
	import { refusedFile, sendChunks, uploadPercent, type PendingUpload } from '#lib/upload.js';

	let {
		projectId,
		modelId,
		process = true,
		onSaved
	}: {
		projectId: string;
		modelId: string;
		/** Whether extraction starts right after the upload or waits until it is asked for. */
		process?: boolean;
		onSaved: () => void | Promise<void>;
	} = $props();
	let input: HTMLInputElement | undefined;
	let busy = $state(false);
	let progress = $state('');
	let error = $state('');
	// The source in flight; it survives a failure so the upload can resume or be discarded.
	let pending = $state.raw<PendingUpload | null>(null);
	/** The rest of the selection, not started yet. */
	let queue = $state.raw<File[]>([]);
	/** Files of the selection the server refused, with the reasons. */
	let refused: string[] = [];
	let unfinished = $derived(Boolean(pending) || queue.length > 0);

	const done = (processNow: boolean) =>
		processNow
			? 'Upload complete. Processing your materials…'
			: 'Upload complete. Process the materials when you are ready.';

	/**
	 * Uploads every file still waiting, the one in flight first, and queues each for processing or
	 * just stores it. After a failure the same call goes on where it stopped.
	 */
	async function uploadWaiting(processingModel: string, processNow: boolean) {
		let stored = 0;
		while (pending || queue.length) {
			if (!pending) {
				const [file, ...rest] = queue;
				progress = `Preparing ${file.name}…`;
				try {
					const started = await api<{ materialId: string; chunkSize: number }>(
						`/api/projects/${projectId}/uploads`,
						{
							body: {
								filename: file.name,
								size: file.size,
								mimeType: file.type || 'application/octet-stream'
							}
						}
					);
					pending = {
						id: started.materialId,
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
			const { id } = pending;
			await sendChunks(
				pending,
				(sequence) => `/api/materials/${id}/chunks/${sequence}`,
				(next) => {
					pending = next;
					progress = `${next.file.name} · ${uploadPercent(next)}%`;
				}
			);
			await api(`/api/materials/${id}/complete`, {
				body: { modelId: processingModel, process: processNow }
			});
			pending = null;
			stored++;
			await onSaved();
		}
		progress = stored ? done(processNow) : '';
		error = refused.join('\n');
	}
	async function attempt(work: () => Promise<void>) {
		busy = true;
		error = '';
		try {
			await work();
		} catch (cause) {
			error = errorText(cause);
		} finally {
			busy = false;
			if (input) input.value = '';
		}
	}
	function upload(files: FileList | null) {
		if (!files?.length || busy) return;
		queue = [...files];
		refused = [];
		return resumeUpload();
	}
	function resumeUpload() {
		if (busy) return;
		// The choices made when the upload starts apply to every file that is waiting.
		const processingModel = modelId;
		const processNow = process;
		return attempt(() => uploadWaiting(processingModel, processNow));
	}
	function discardUpload() {
		if (busy) return;
		return attempt(async () => {
			if (pending) await api(`/api/materials/${pending.id}`, { method: 'DELETE' });
			pending = null;
			queue = [];
			progress = '';
			await onSaved();
		});
	}
</script>

<div class="space-y-3">
	<input
		{@attach (element) => {
			input = element;
		}}
		type="file"
		multiple
		class="sr-only"
		tabindex="-1"
		aria-label="Select study materials"
		onchange={(event) => upload(event.currentTarget.files)}
	/>
	<div class="flex gap-2">
		<Button
			variant="outline"
			class="min-w-0 flex-1"
			disabled={busy || unfinished}
			onclick={() => input?.click()}
		>
			<Upload />{busy ? 'Uploading…' : 'Upload materials'}
		</Button>
		{#if unfinished}
			<Button variant="ghost" disabled={busy} onclick={resumeUpload}>
				<RefreshCw /><span class="sr-only">Resume upload</span>
			</Button>
			<Button variant="ghost" disabled={busy} onclick={discardUpload}>Discard</Button>
		{/if}
	</div>
	<p class="text-xs leading-relaxed text-muted-foreground">
		Audio, video, documents, slides, and images.
	</p>
	{#if progress}
		<p role="status" class="text-xs break-words text-muted-foreground">
			{progress}{queue.length ? ` · ${plural(queue.length, 'file')} left` : ''}
		</p>
	{/if}
	{#if error}
		<p role="alert" class="text-sm break-words whitespace-pre-line text-destructive">{error}</p>
	{/if}
</div>
