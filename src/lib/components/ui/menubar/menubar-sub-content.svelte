<script lang="ts">
	import { Menubar as MenubarPrimitive } from 'bits-ui';
	import { cn } from '#lib/utils.js';

	let {
		ref = $bindable(null),
		class: className,
		...restProps
	}: MenubarPrimitive.SubContentProps = $props();
</script>

<MenubarPrimitive.SubContent
	bind:ref
	data-slot="menubar-sub-content"
	class={cn(
		'z-50 min-w-32 origin-(--bits-menubar-content-transform-origin) overflow-hidden rounded-lg border bg-popover p-1 text-popover-foreground',
		className
	)}
	{...restProps}
/>
