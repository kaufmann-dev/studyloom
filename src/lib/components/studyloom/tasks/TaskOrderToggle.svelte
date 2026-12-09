<script lang="ts">
	import * as ToggleGroup from '#lib/components/ui/toggle-group/index.js';
	import { getTasks } from '#lib/tasks.svelte.js';

	/** Switches the open task lists between deadline order and newest first. */
	const tasks = getTasks();
</script>

<ToggleGroup.Root
	type="single"
	variant="outline"
	size="sm"
	aria-label="Sort tasks"
	bind:value={
		() => tasks.order,
		(next) => {
			if (next === 'deadline' || next === 'newest') tasks.setOrder(next);
		}
	}
>
	<ToggleGroup.Item value="deadline" title="Earliest deadline first">Deadline</ToggleGroup.Item>
	<ToggleGroup.Item value="newest" title="Most recently opened first, then by deadline">
		Newest
	</ToggleGroup.Item>
</ToggleGroup.Root>
