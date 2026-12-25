<script lang="ts">
	import { page } from '$app/state';
	import logo from '#lib/assets/favicon.svg';
	import Button from '#lib/components/ui/button/button.svelte';
	const legalDomain = 'studyloom.kaufmann.dev';
	// The server only returns to local pages, whatever arrives here.
	let signInHref = $derived(
		`/auth/start?returnTo=${encodeURIComponent(page.url.searchParams.get('returnTo') ?? '/')}`
	);
</script>

<svelte:head><title>Sign in · Studyloom</title></svelte:head>
<div
	class="mx-auto flex min-h-svh w-full max-w-[calc(20rem+2rem)] flex-col justify-center px-4 py-12"
>
	<!-- A mask, so that the logo follows the theme chosen in the app and not only the system's. -->
	<span
		aria-hidden="true"
		class="mb-6 size-10 bg-primary"
		style:mask={`url("${logo}") center / contain no-repeat`}
	></span>
	<h1 class="text-2xl font-semibold">Studyloom</h1>
	<p class="mt-2 text-sm text-muted-foreground">
		Bring your recordings and course materials together. Build understanding with source-backed
		conversations, summaries, and quizzes.
	</p>
	{#if page.url.searchParams.has('error')}
		<p role="alert" class="mt-4 text-sm text-destructive">
			Sign-in could not be completed. Please try again.
		</p>
	{/if}
	<Button href={signInHref} class="mt-6 w-full">Sign in with Pocket ID</Button>
	<div class="mt-10 flex gap-4 text-xs text-muted-foreground">
		<a
			class="hover:text-foreground"
			href={`https://legal.kaufmann.dev/imprint?site=${legalDomain}`}
		>
			Imprint
		</a>
		<a
			class="hover:text-foreground"
			href={`https://legal.kaufmann.dev/privacy?site=${legalDomain}`}
		>
			Privacy
		</a>
	</div>
</div>
