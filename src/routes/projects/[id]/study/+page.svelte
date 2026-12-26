<script lang="ts">
	import {
		GraduationCap,
		Headphones,
		ListChecks,
		NotebookText,
		Presentation,
		Sparkles
	} from '@lucide/svelte';
	import type { StudyOutput } from '#lib/domain.js';
	import Button from '#lib/components/ui/button/button.svelte';
	import GenerateDialog from '#lib/components/studyloom/GenerateDialog.svelte';
	import OutputList from '#lib/components/studyloom/OutputList.svelte';
	import { getProject } from '#lib/project.svelte.js';
	import { STUDY_TOOLS } from '#lib/study-tools.js';

	const project = getProject();
	const TOOLS = [
		{ kind: 'lesson', icon: Presentation },
		{ kind: 'summary', icon: NotebookText },
		{ kind: 'quiz', icon: ListChecks },
		{ kind: 'audio', icon: Headphones },
		{ kind: 'session', icon: GraduationCap }
	] as const;
	/** The kind of study tool being created in the dialog. */
	let creating = $state<StudyOutput['kind'] | null>(null);
	let outputs = $derived(project.data?.outputs ?? []);
</script>

<div class="grid grid-cols-1 gap-x-3 gap-y-10 xl:grid-cols-2">
	{#each TOOLS as tool (tool.kind)}
		{const copy = $derived(STUDY_TOOLS[tool.kind])}
		<section
			class="grid min-w-0 grid-cols-1 content-start gap-3 xl:row-span-2 xl:grid-rows-subgrid"
			aria-labelledby="study-{tool.kind}"
		>
			<div class="flex items-start justify-between gap-4">
				<div class="min-w-0">
					<h2 id="study-{tool.kind}" class="flex items-center gap-2 text-base font-semibold">
						<tool.icon class="size-4 shrink-0" aria-hidden="true" />{copy.heading}
					</h2>
					<p class="mt-0.5 text-xs text-muted-foreground">{copy.intro}</p>
				</div>
				<Button
					variant="soft"
					class="shrink-0"
					aria-label={`Create ${copy.one}`}
					onclick={() => (creating = tool.kind)}
				>
					<Sparkles />Create
				</Button>
			</div>
			<OutputList
				outputs={outputs.filter((output) => output.kind === tool.kind)}
				empty={`Your ${copy.many} will appear here.`}
			/>
		</section>
	{/each}
</div>

<GenerateDialog kind={creating} onClose={() => (creating = null)} />
