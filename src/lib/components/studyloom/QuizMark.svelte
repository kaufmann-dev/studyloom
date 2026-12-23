<script lang="ts">
	import { Check, LoaderCircle, TriangleAlert, X } from '@lucide/svelte';
	import type { Mark } from '#lib/study/quiz.svelte.js';

	/** What became of a question, as the icon beside it in a list of results. */
	let { mark }: { mark: Mark } = $props();
</script>

{#if mark === 'correct'}
	<Check class="size-4 shrink-0 text-primary-ink" aria-hidden="true" />
{:else if mark === 'partial' || mark === 'incorrect'}
	<X class="size-4 shrink-0 text-warning" aria-hidden="true" />
{:else if mark === 'grading'}
	<LoaderCircle class="size-4 shrink-0 animate-spin text-muted-foreground" aria-hidden="true" />
{:else if mark === 'failed'}
	<TriangleAlert class="size-4 shrink-0 text-warning" aria-hidden="true" />
{:else}
	<span class="size-4 shrink-0" aria-hidden="true"></span>
{/if}
