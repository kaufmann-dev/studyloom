<script lang="ts">
	import { CalendarDays, GraduationCap, MapPin, Repeat } from '@lucide/svelte';
	import type { Occurrence } from '#lib/domain.js';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { relativeDay, timeRange } from '#lib/calendar.js';

	let {
		occurrences,
		now,
		date,
		showDay = false,
		showProject = true,
		onSelect,
		class: className = ''
	}: {
		occurrences: Occurrence[];
		now: Date;
		/** The day the list belongs to, for events that span several days. */
		date?: string;
		/** Prefixes each row with its day, for lists that mix several days. */
		showDay?: boolean;
		showProject?: boolean;
		onSelect: (occurrence: Occurrence) => void;
		class?: string;
	} = $props();
</script>

<ul class={['space-y-2', className]}>
	{#each occurrences as occurrence (occurrence.key)}
		<li>
			<button
				type="button"
				class="flex w-full items-center gap-3 rounded-lg bg-card px-4 py-2.5 text-left hover:tint-muted focus-visible:-outline-offset-2"
				onclick={() => onSelect(occurrence)}
			>
				<CalendarDays class="size-4 shrink-0 text-primary" />
				<span class="min-w-0 flex-1">
					<span class="flex flex-wrap items-center gap-1.5 text-sm font-medium break-words">
						{occurrence.title}
						{#if occurrence.repeating}
							<Repeat class="size-3.5 shrink-0 text-muted-foreground" aria-label="Repeats" />
						{/if}
						{#if occurrence.source === 'moodle'}
							<Badge variant="secondary"><GraduationCap />Moodle</Badge>
						{/if}
					</span>
					<span
						class="mt-1 flex items-center gap-x-2 gap-y-1 text-xs text-muted-foreground sm:flex-wrap"
					>
						<span class="shrink-0">
							{showDay ? `${relativeDay(occurrence.startDate, now)} · ` : ''}{timeRange(
								occurrence,
								date
							)}
						</span>
						{#if occurrence.location}
							<span class="flex min-w-0 items-center gap-1">
								<MapPin class="size-3 shrink-0" /><span class="truncate">
									{occurrence.location}
								</span>
							</span>
						{/if}
						{#if showProject && occurrence.projectName}<span
								class={['min-w-0 truncate', occurrence.location && 'max-sm:hidden']}
							>
								{occurrence.projectName}
							</span>{/if}
					</span>
				</span>
			</button>
		</li>
	{/each}
</ul>
