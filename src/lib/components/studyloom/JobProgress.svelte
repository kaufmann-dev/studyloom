<script lang="ts">
	import { isActiveJob, type Job } from '#lib/domain.js';
	import { jobProgressLines } from '#lib/job-progress.js';

	let { job }: { job: Job } = $props();
	let lines = $derived(jobProgressLines(job));
	let stopped = $derived(!isActiveJob(job) && job.status !== 'succeeded');

	const resetTime = (value: string) =>
		new Intl.DateTimeFormat(undefined, {
			year: 'numeric',
			month: 'short',
			day: 'numeric',
			hour: 'numeric',
			minute: '2-digit',
			timeZoneName: 'short'
		}).format(new Date(value));
</script>

<div class="space-y-0.5 text-xs wrap-anywhere whitespace-normal text-muted-foreground">
	{#if lines.stage}<p>{lines.stage}</p>{/if}
	{#if lines.saved}<p>{lines.saved}</p>{/if}
	{#if lines.next}<p>{lines.next}</p>{/if}
	{#if stopped}
		{#if job.limit}
			<p>
				{job.limit.provider} usage limit reached.
				{#if job.limit.resetsAt}
					Retry after <time datetime={job.limit.resetsAt}>{resetTime(job.limit.resetsAt)}</time>.
				{:else}
					Retry when usage is available.
				{/if}
			</p>
		{:else}
			<p class="text-destructive">
				{job.error || (job.status === 'cancelled' ? 'Cancelled' : 'Failed')}
			</p>
		{/if}
	{/if}
</div>
