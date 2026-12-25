<script lang="ts">
	import { GraduationCap, Repeat } from '@lucide/svelte';
	import type { Occurrence } from '#lib/domain.js';
	import { timeRange } from '#lib/calendar.js';

	let {
		occurrence,
		date = occurrence.startDate,
		onSelect
	}: {
		occurrence: Occurrence;
		/** The day the chip is shown on, for events that span several days. */
		date?: string;
		onSelect: (occurrence: Occurrence) => void;
	} = $props();
	let time = $derived(
		occurrence.startTime && date === occurrence.startDate ? `${occurrence.startTime} ` : ''
	);
</script>

<button
	type="button"
	class="relative flex h-6 w-full min-w-0 items-center gap-1 rounded-sm bg-background tint-primary-soft px-1.5 text-left text-xs font-medium text-primary-soft-foreground hover:tint-primary-soft-strong"
	aria-label={`${occurrence.source === 'moodle' ? 'Moodle event' : 'Event'}: ${occurrence.title}, ${timeRange(occurrence, date)}`}
	onclick={() => onSelect(occurrence)}
>
	{#if occurrence.source === 'moodle'}<GraduationCap class="size-3 shrink-0" />{/if}
	<span class="truncate">{time}{occurrence.title}</span>
	{#if occurrence.repeating}<Repeat class="size-3 shrink-0" />{/if}
</button>
