<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { RotateCcw } from '@lucide/svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import logo from '#lib/assets/favicon.svg';

	// SvelteKit's generic messages ("Not Found", "Internal Error", ...) add nothing to the title.
	const detail = $derived.by(() => {
		const message = page.error?.message;
		const generic = ['Not Found', 'Forbidden', 'Internal Error', `Error: ${page.status}`];
		return message && !generic.includes(message) ? message : null;
	});

	const content = $derived.by(() => {
		if (page.status === 404)
			return {
				title: 'Page not found',
				description:
					detail ?? "This page doesn't exist. It may have been moved, or the address has a typo."
			};
		if (page.status === 403)
			return {
				title: 'Access denied',
				description: detail ?? "You don't have permission to view this page."
			};
		if (page.status < 500)
			return {
				title: 'Request could not be completed',
				description: detail ?? 'The request was invalid.'
			};
		return {
			title: 'Something went wrong',
			description: 'An unexpected error occurred. Try again in a moment.'
		};
	});
</script>

<svelte:head>
	<title>{content.title} · Studyloom</title>
</svelte:head>

<div class="mx-auto flex min-h-[70svh] w-full max-w-80 flex-col justify-center">
	<!-- A mask, so that the logo follows the theme chosen in the app and not only the system's. -->
	<span
		aria-hidden="true"
		class="mb-6 size-10 bg-primary"
		style:mask={`url("${logo}") center / contain no-repeat`}
	></span>
	<h1 class="text-2xl font-semibold">{content.title}</h1>
	<p class="mt-2 text-sm text-muted-foreground">{content.description}</p>
	<div class="mt-6 space-y-2">
		{#if page.status >= 500}
			<Button class="w-full" onclick={() => location.reload()}><RotateCcw />Try again</Button>
		{/if}
		<Button
			href={resolve('/')}
			class="w-full"
			variant={page.status >= 500 ? 'secondary' : 'default'}
		>
			Back to home
		</Button>
	</div>
	<p class="mt-6 text-xs text-muted-foreground">Error {page.status}</p>
</div>
