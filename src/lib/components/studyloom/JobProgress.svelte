<script lang="ts">
	import { isActiveJob, type Job } from '#lib/domain.js';
	import { jobProgressLines } from '#lib/job-progress.js';
	import { limitText } from '#lib/provider-limits.js';

	let { job }: { job: Job } = $props();
	let lines = $derived(jobProgressLines(job));
	let stopped = $derived(!isActiveJob(job) && job.status !== 'succeeded');
	let limit = $derived(job.limit && limitText(job.limit));
</script>

<div class="space-y-0.5 text-xs wrap-anywhere whitespace-normal text-muted-foreground">
	{#if lines.stage}<p>{lines.stage}</p>{/if}
	{#if lines.saved}<p>{lines.saved}</p>{/if}
	{#if lines.next}<p>{lines.next}</p>{/if}
	{#if stopped}
		{#if limit}
			<p>{limit.title} {limit.detail}</p>
		{:else}
			<p class="text-destructive">
				{job.error || (job.status === 'cancelled' ? 'Cancelled' : 'Failed')}
			</p>
		{/if}
	{/if}
</div>
