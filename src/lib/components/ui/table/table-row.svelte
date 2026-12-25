<script lang="ts">
	import { cn, type WithElementRef } from '#lib/utils.js';
	import type { HTMLAttributes } from 'svelte/elements';

	let {
		ref = $bindable(null),
		class: className,
		children,
		...restProps
	}: WithElementRef<HTMLAttributes<HTMLTableRowElement>> = $props();
</script>

<tr
	bind:this={ref}
	data-slot="table-row"
	class={cn(
		'h-8 border-b border-border-soft hover:bg-muted has-aria-expanded:bg-muted data-[state=selected]:bg-selected',
		className
	)}
	{...restProps}
>
	{@render children?.()}
</tr>
