<script lang="ts">
	import type { ReadAlong } from '#lib/read-along.svelte.js';
	import { playingTime } from '#lib/sources.js';

	let {
		readAlong,
		onChoose
	}: {
		readAlong: ReadAlong;
		/** Called after a chapter or part was chosen, so a sheet can close. */
		onChoose?: () => void;
	} = $props();

	function choose(startMs: number) {
		readAlong.seek(startMs, { play: true });
		onChoose?.();
	}
</script>

<nav aria-label="Chapters">
	<ol class="space-y-0.5 text-sm">
		{#each readAlong.chapters as chapter, c (chapter.startMs)}
			{const here = $derived(c === readAlong.chapter)}
			<li>
				<button
					type="button"
					class={[
						'flex w-full items-baseline gap-2 rounded-md px-3 py-1.5 text-left hover:bg-muted focus-visible:-outline-offset-2 pointer-coarse:py-3',
						here && 'bg-muted font-semibold'
					]}
					aria-current={here ? 'true' : undefined}
					onclick={() => choose(chapter.startMs)}
				>
					<span class="min-w-0 flex-1">{c + 1}. {chapter.title}</span>
					<span class="shrink-0 text-xs font-normal text-muted-foreground tabular-nums">
						{playingTime(chapter.startMs)}
					</span>
				</button>
				{#if chapter.parts.length > 1}
					<ol class="pl-4">
						{#each chapter.parts as part, p (part.startMs)}
							{const playing = $derived(here && p === readAlong.part)}
							<li>
								<button
									type="button"
									class={[
										'flex w-full items-baseline gap-2 rounded-md px-3 py-1 text-left text-xs hover:bg-muted focus-visible:-outline-offset-2 pointer-coarse:py-3',
										playing ? 'font-semibold text-foreground' : 'text-muted-foreground'
									]}
									aria-current={playing ? 'true' : undefined}
									onclick={() => choose(part.startMs)}
								>
									<span class="min-w-0 flex-1">Part {p + 1}: {part.title}</span>
									<span class="shrink-0 tabular-nums">{playingTime(part.startMs)}</span>
								</button>
							</li>
						{/each}
					</ol>
				{/if}
			</li>
		{/each}
	</ol>
</nav>
