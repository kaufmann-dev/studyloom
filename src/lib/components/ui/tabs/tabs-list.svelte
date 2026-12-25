<script lang="ts">
	import { Tabs as TabsPrimitive } from 'bits-ui';
	import { cn } from '#lib/utils.js';

	let { ref = $bindable(null), class: className, ...restProps }: TabsPrimitive.ListProps = $props();
</script>

<TabsPrimitive.List
	bind:ref
	data-slot="tabs-list"
	class={cn(
		'group/tabs-list flex w-fit max-w-full flex-wrap items-center gap-1 group-data-vertical/tabs:flex-col group-data-vertical/tabs:items-stretch',
		className
	)}
	{...restProps}
/>
