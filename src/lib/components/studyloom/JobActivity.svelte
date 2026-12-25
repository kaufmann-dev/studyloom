<script lang="ts">
	import { Pause } from '@lucide/svelte';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import { canResumeReview } from '#lib/sources.js';
	import { jobProgressLines } from '#lib/job-progress.js';
	import JobProgress from './JobProgress.svelte';
	import { toast } from 'svelte-sonner';
	import {
		interruptedJobs,
		isActiveJob,
		type Job,
		type JobKind,
		type Material
	} from '#lib/domain.js';
	import Button from '#lib/components/ui/button/button.svelte';
	import { Spinner } from '#lib/components/ui/spinner/index.js';
	import { api, errorText } from '#lib/ui.js';

	/** The project's running jobs, with saved review progress and actions for interrupted jobs. */
	let {
		jobs,
		materials,
		onChanged,
		class: className = ''
	}: {
		jobs: Job[];
		materials: Pick<Material, 'id' | 'name'>[];
		onChanged: () => void | Promise<void>;
		class?: string;
	} = $props();

	const KIND_LABELS: Record<JobKind, string> = {
		ingest: 'Processing source',
		recover: 'Saving recording',
		chat: 'Chat answer',
		summary: 'Summary',
		quiz: 'Quiz',
		audio: 'Audio summary',
		session: 'Study session',
		lesson: 'Lesson',
		voice: 'Lesson voice',
		grade: 'Grading'
	};
	const isCreation = (job: Job) => ['lesson', 'quiz', 'audio', 'session'].includes(job.kind);
	const nameOf = (job: Job) => materials.find((material) => material.id === job.materialId)?.name;
	let discarding = $state.raw<Job | null>(null);
	let busy = $state('');
	let active = $derived(jobs.filter(isActiveJob));
	let stopped = $derived(interruptedJobs(jobs));
	let resumable = $derived(stopped.filter(canResumeReview));
	let interrupted = $derived(stopped.filter((job) => !canResumeReview(job)).slice(0, 10));

	async function discardProgress() {
		if (!discarding) return;
		await api(`/api/jobs/${discarding.id}`, { method: 'DELETE' });
		await onChanged();
	}

	async function act(job: Job, action: 'cancel' | 'retry' | 'dismiss') {
		busy = job.id;
		try {
			if (action === 'dismiss') await api(`/api/jobs/${job.id}`, { method: 'DELETE' });
			else await api(`/api/jobs/${job.id}/${action}`, { body: {} });
			await onChanged();
		} catch (cause) {
			toast.error(errorText(cause));
		} finally {
			busy = '';
		}
	}
</script>

{#if active.length || resumable.length || interrupted.length}
	<div class={['space-y-6', className]}>
		{#if active.length}
			<section aria-labelledby="active-jobs-heading">
				<h2 id="active-jobs-heading" class="mb-3 text-base font-semibold">
					In progress <span class="text-sm font-normal text-muted-foreground">
						({active.length})
					</span>
				</h2>
				<ul class="max-h-56 space-y-1 overflow-y-auto rounded-lg bg-card p-2">
					{#each active as job (job.id)}
						<li class="flex items-center gap-3 px-2 py-1">
							<Spinner class="size-3 shrink-0" role="presentation" />
							<div class="min-w-0 flex-1 text-xs">
								<p class="text-sm font-medium">
									{KIND_LABELS[job.kind]}{job.kind === 'ingest' && nameOf(job)
										? ` · ${nameOf(job)}`
										: ''}
									{#if job.status === 'queued'}
										<span class="font-normal text-muted-foreground">· queued</span>
									{/if}
								</p>
								<JobProgress {job} />
							</div>
							<Button
								variant="secondary"
								size="sm"
								disabled={busy === job.id}
								onclick={() => act(job, 'cancel')}
							>
								Cancel
							</Button>
						</li>
					{/each}
				</ul>
			</section>
		{/if}
		{#if resumable.length}
			<section aria-labelledby="paused-jobs-heading">
				<h2 id="paused-jobs-heading" class="mb-3 text-base font-semibold">Resume processing</h2>
				<ul class="space-y-2">
					{#each resumable as job (job.id)}
						<li
							class="flex flex-wrap items-center gap-3 rounded-lg bg-card py-2.5 pr-2 pl-4 text-xs"
						>
							<Pause class="size-4 shrink-0" aria-hidden="true" />
							<div class="min-w-40 flex-1">
								<p class="text-sm font-medium break-words">{nameOf(job) ?? 'Source'}</p>
								<JobProgress {job} />
							</div>
							<Button
								variant="soft"
								size="sm"
								disabled={busy === job.id}
								onclick={() => act(job, 'retry')}
							>
								{jobProgressLines(job).resumable ? 'Resume processing' : 'Retry'}
							</Button>
							<Button
								variant="secondary"
								size="sm"
								disabled={busy === job.id}
								onclick={() => (discarding = job)}
							>
								Discard progress
							</Button>
						</li>
					{/each}
				</ul>
			</section>
		{/if}
		{#if interrupted.length}
			<details>
				<summary class="cursor-pointer text-sm text-muted-foreground hover:text-foreground">
					Interrupted jobs ({interrupted.length})
				</summary>
				<ul class="mt-2 space-y-2">
					{#each interrupted as job (job.id)}
						<li
							class="flex flex-wrap items-center gap-3 rounded-lg bg-card py-2.5 pr-2 pl-4 text-xs"
						>
							<div class="min-w-40 flex-1">
								<p class="text-sm font-medium">{KIND_LABELS[job.kind]}</p>
								<JobProgress {job} />
							</div>
							<Button
								variant="secondary"
								size="sm"
								disabled={busy === job.id}
								onclick={() => act(job, 'retry')}
							>
								{jobProgressLines(job).resumable
									? isCreation(job)
										? 'Resume creation'
										: 'Resume'
									: 'Retry'}
							</Button>
							<Button
								variant="secondary"
								size="sm"
								disabled={busy === job.id}
								onclick={() => act(job, 'dismiss')}
							>
								Dismiss
							</Button>
						</li>
					{/each}
				</ul>
			</details>
		{/if}
	</div>
{/if}

<ConfirmDialog
	bind:open={
		() => discarding !== null,
		(open) => {
			if (!open) discarding = null;
		}
	}
	title={`Discard processing progress for “${discarding ? (nameOf(discarding) ?? 'Source') : ''}”?`}
	description="The next attempt will process the source from the beginning. Your original file is kept."
	confirmLabel="Discard progress"
	onConfirm={discardProgress}
/>
