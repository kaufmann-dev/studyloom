<script lang="ts">
	import { resolve } from '$app/paths';
	import type { OutputSummary } from '#lib/domain.js';
	import { dateLabel, plural } from '#lib/ui.js';

	/** Saved outputs of one kind, each linking to its own page. */
	let { outputs, empty }: { outputs: OutputSummary[]; empty: string } = $props();
</script>

{#if outputs.length}
	<ul class="space-y-2">
		{#each outputs as output (output.id)}
			<li>
				<a
					href={resolve('/projects/[id]/outputs/[outputId]', {
						id: output.projectId,
						outputId: output.id
					})}
					class="block min-w-0 rounded-lg bg-card px-4 py-2.5 hover:tint-muted focus-visible:-outline-offset-2"
				>
					<span class="block truncate text-sm font-medium" title={output.title}>
						{output.title}
					</span>
					<span class="mt-0.5 block text-xs text-muted-foreground">
						{dateLabel(output.createdAt)} · {plural(output.materialIds.length, 'source')}
					</span>
				</a>
			</li>
		{/each}
	</ul>
{:else}
	<p class="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">{empty}</p>
{/if}
