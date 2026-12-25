<script lang="ts">
	import {
		planSegments,
		planSittings,
		STUDY_VERDICT_LABELS,
		type Material,
		type StudyPlan,
		type StudyRun
	} from '#lib/domain.js';
	import Badge from '#lib/components/ui/badge/badge.svelte';
	import { dateLabel } from '#lib/ui.js';
	import Citations from './Citations.svelte';

	let {
		run,
		plan,
		projectId,
		materials
	}: { run: StudyRun; plan: StudyPlan; projectId: string; materials: Material[] } = $props();
	/** Segments are numbered across the plan; a run covers the range of its sitting. */
	let segments = $derived(planSegments(plan));
	let range = $derived(planSittings(plan)[run.partIndex] ?? { first: 0, end: segments.length });
	let answers = $derived(
		run.answers.filter(
			(answer) => answer.segmentIndex >= range.first && answer.segmentIndex < range.end
		)
	);
	let review = $derived(answers.filter((answer) => answer.gap));
	let parts = $derived(
		segments
			.slice(range.first, range.end)
			.map((segment, offset) => ({
				segment,
				index: range.first + offset,
				answers: answers.filter((answer) => answer.segmentIndex === range.first + offset)
			}))
			.filter((part) => part.answers.length)
	);
</script>

<details class="rounded-lg bg-card p-4">
	<summary class="cursor-pointer text-sm font-medium">
		{dateLabel(run.createdAt)} · {run.status === 'complete' ? 'Finished' : 'In progress'} · {parts.length
			? `${answers.filter((answer) => answer.verdict === 'correct').length} of ${parts.length} parts correct`
			: 'No answers yet'}
	</summary>
	<div class="mt-4 space-y-5">
		{#if review.length}
			<div>
				<h4 class="text-sm font-semibold">Review these</h4>
				<ul class="mt-2 list-disc space-y-1 pl-5 text-sm">
					{#each review as answer (answer.id)}
						<li>{segments[answer.segmentIndex]?.title}: {answer.gap}</li>
					{/each}
				</ul>
			</div>
		{/if}
		{#each parts as part (part.index)}
			{const last = $derived(part.answers[part.answers.length - 1])}
			<div class="space-y-2 pt-2">
				<p class="text-sm font-medium">{part.index - range.first + 1}. {part.segment.question}</p>
				{#each part.answers as answer (answer.id)}
					<div class="space-y-1 text-sm">
						<p>
							<Badge variant={answer.verdict === 'correct' ? 'success' : 'warning'}>
								{STUDY_VERDICT_LABELS[answer.verdict]}
							</Badge>
							<span class="ml-1 text-muted-foreground">
								{answer.answer ? `“${answer.answer}”` : 'No answer given'}
							</span>
						</p>
						<p class="leading-6">{answer.feedback}</p>
					</div>
				{/each}
				{#if last.verdict !== 'correct'}
					<div class="rounded-md bg-muted p-3 text-sm">
						<p><span class="font-medium">Model answer:</span> {part.segment.modelAnswer}</p>
						<ul class="mt-2 list-disc space-y-1 pl-5">
							{#each [...new Set(part.segment.keyPoints)] as point (point)}<li>{point}</li>{/each}
						</ul>
						<Citations {projectId} citations={part.segment.citations} {materials} />
					</div>
				{/if}
			</div>
		{/each}
	</div>
</details>
