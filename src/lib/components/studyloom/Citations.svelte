<script lang="ts">
	import { resolve } from '$app/paths';
	import type { Path } from '$app/types';
	import { BookOpen } from '@lucide/svelte';
	import type { Citation, Material } from '#lib/domain.js';
	let {
		projectId,
		citations,
		materials = []
	}: { projectId: string; citations: Citation[]; materials?: Material[] } = $props();
	let unique = $derived([
		...new Map(
			citations.map((citation) => [`${citation.materialId}:${citation.locator}`, citation])
		).values()
	]);
</script>

{#if citations.length}<div class="mt-4 flex flex-wrap gap-2 first:mt-0" aria-label="Sources">
		{#each unique as citation (`${citation.materialId}:${citation.locator}`)}<a
				class="inline-flex max-w-full items-center gap-1.5 rounded-sm bg-muted px-2 py-1 text-xs hover:bg-accent pointer-coarse:py-2"
				href={resolve(
					`/projects/${projectId}/sources/${citation.materialId}?locator=${encodeURIComponent(citation.locator)}` as Path
				)}
				title={citation.quote ?? citation.locator}
			>
				<BookOpen class="size-3 shrink-0 text-primary" /><span class="truncate">
					{materials.find((material) => material.id === citation.materialId)?.name ?? 'Source'} · {citation.locator}
				</span>
			</a>{/each}
	</div>{/if}
