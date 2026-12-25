<script lang="ts" module>
	import { type VariantProps, tv } from 'tailwind-variants';
	import { cn, type WithElementRef } from '#lib/utils.js';
	import type { HTMLAnchorAttributes, HTMLButtonAttributes } from 'svelte/elements';

	export const buttonVariants = tv({
		base: "group/button inline-flex shrink-0 items-center justify-center gap-2 rounded-full border border-transparent text-sm font-medium whitespace-nowrap select-none disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
		variants: {
			variant: {
				/** The one main action of a view. */
				default: 'bg-primary font-semibold text-primary-foreground hover:bg-primary-strong',
				/** Actions beside the main one. */
				soft: 'bg-primary-soft text-primary-soft-foreground hover:bg-primary-soft-strong',
				/** Buttons that only lead somewhere or back, such as Cancel. */
				secondary: 'bg-secondary text-secondary-foreground hover:bg-accent aria-expanded:bg-accent',
				/** Icon buttons. */
				ghost:
					'text-muted-foreground hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground aria-pressed:text-foreground',
				destructive:
					'bg-destructive-tag text-destructive-tag-foreground hover:bg-[color-mix(in_oklab,var(--foreground)_8%,var(--destructive-tag))]',
				/** Only the final confirmation of something that cannot be undone. */
				'destructive-final':
					'bg-destructive font-semibold text-destructive-foreground hover:bg-[color-mix(in_oklab,var(--foreground)_15%,var(--destructive))]',
				link: 'rounded-sm text-primary-ink underline-offset-4 hover:underline'
			},
			size: {
				default: 'h-10 px-4 pointer-coarse:h-11',
				xs: 'h-7 gap-1 px-2.5 text-xs pointer-coarse:h-11',
				sm: 'h-8 gap-1.5 px-3 pointer-coarse:h-11',
				lg: 'h-11 px-5',
				icon: "size-10 pointer-coarse:size-11 [&_svg:not([class*='size-'])]:size-4.5",
				'icon-xs': 'size-7 pointer-coarse:size-11',
				'icon-sm': "size-8 pointer-coarse:size-11 [&_svg:not([class*='size-'])]:size-4.5",
				'icon-lg': "size-11 [&_svg:not([class*='size-'])]:size-5"
			}
		},
		defaultVariants: {
			variant: 'default',
			size: 'default'
		}
	});

	export type ButtonVariant = VariantProps<typeof buttonVariants>['variant'];
	export type ButtonSize = VariantProps<typeof buttonVariants>['size'];

	export type ButtonProps = WithElementRef<HTMLButtonAttributes> &
		WithElementRef<HTMLAnchorAttributes> & {
			variant?: ButtonVariant;
			size?: ButtonSize;
		};
</script>

<script lang="ts">
	let {
		class: className,
		variant = 'default',
		size = 'default',
		ref = $bindable(null),
		href = undefined,
		type = 'button',
		disabled,
		children,
		...restProps
	}: ButtonProps = $props();
</script>

<!-- eslint-disable svelte/no-navigation-without-resolve -->
{#if href}
	<a
		bind:this={ref}
		data-slot="button"
		class={cn(buttonVariants({ variant, size }), className)}
		href={disabled ? undefined : href}
		aria-disabled={disabled}
		role={disabled ? 'link' : undefined}
		tabindex={disabled ? -1 : undefined}
		{...restProps}
	>
		{@render children?.()}
	</a>
{:else}
	<button
		bind:this={ref}
		data-slot="button"
		class={cn(buttonVariants({ variant, size }), className)}
		{type}
		{disabled}
		{...restProps}
	>
		{@render children?.()}
	</button>
{/if}
<!-- eslint-enable svelte/no-navigation-without-resolve -->
