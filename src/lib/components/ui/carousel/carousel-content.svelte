<script lang="ts">
	import emblaCarouselSvelte from 'embla-carousel-svelte';
	import { fromAction } from 'svelte/attachments';
	import { on } from 'svelte/events';
	import { cn, type WithElementRef } from '#lib/utils.js';
	import { getEmblaContext } from './context.js';
	import type { HTMLAttributes } from 'svelte/elements';

	let {
		ref = $bindable(null),
		class: className,
		children,
		...restProps
	}: WithElementRef<HTMLAttributes<HTMLDivElement>> = $props();

	const emblaCtx = getEmblaContext('<Carousel.Content/>');
	type EmblaInitEvent = Parameters<typeof emblaCtx.onInit>[0];
	const embla = fromAction(
		emblaCarouselSvelte,
		(): NonNullable<Parameters<typeof emblaCarouselSvelte>[1]> => ({
			options: {
				container: '[data-embla-container]',
				slides: '[data-embla-slide]',
				...emblaCtx.options,
				axis: emblaCtx.orientation === 'horizontal' ? 'x' : 'y'
			},
			plugins: emblaCtx.plugins
		})
	);
</script>

<div
	data-slot="carousel-content"
	class="overflow-hidden"
	{@attach (node) => on(node, 'emblaInit', (event) => emblaCtx.onInit(event as EmblaInitEvent))}
	{@attach embla}
>
	<div
		bind:this={ref}
		class={cn(
			'flex',
			emblaCtx.orientation === 'horizontal' ? '-ms-4' : '-mt-4 flex-col',
			className
		)}
		data-embla-container=""
		{...restProps}
	>
		{@render children?.()}
	</div>
</div>
