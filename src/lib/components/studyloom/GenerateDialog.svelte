<script lang="ts">
	import type { StudyOutput } from '#lib/domain.js';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { getProject } from '#lib/project.svelte.js';
	import { STUDY_TOOLS } from '#lib/study-tools.js';
	import GenerateForm from './GenerateForm.svelte';
	import SourcePicker from './SourcePicker.svelte';

	/** The dialog that creates a study tool from the selected sources. */
	let {
		kind,
		baseQuizId,
		onClose
	}: {
		/** The kind of study tool being created; null while the dialog is closed. */
		kind: StudyOutput['kind'] | null;
		/** A quiz to model a new quiz on from the start. */
		baseQuizId?: string;
		onClose: () => void;
	} = $props();
	const project = getProject();
	let quizzes = $derived((project.data?.outputs ?? []).filter((output) => output.kind === 'quiz'));
	let available = $derived(project.readable.map((material) => material.id));
	/** The sets of exercises the selected sources hold, merged by name in source order. */
	let exerciseSets = $derived.by(() => {
		const sets = project.materials
			.filter((material) => project.selected.includes(material.id))
			.flatMap((material) => material.counts.exerciseSets);
		return sets
			.map((set) => set.name)
			.filter((name, i, names) => names.indexOf(name) === i)
			.map((name) => ({
				name,
				exercises: sets
					.filter((set) => set.name === name)
					.reduce((sum, set) => sum + set.exercises, 0)
			}));
	});
</script>

<Dialog.Root
	bind:open={
		() => kind !== null,
		(open) => {
			if (!open) onClose();
		}
	}
>
	<Dialog.Content class="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
		{#if kind}
			<Dialog.Header>
				<Dialog.Title>{STUDY_TOOLS[kind].title}</Dialog.Title>
				<Dialog.Description>{STUDY_TOOLS[kind].intro}</Dialog.Description>
			</Dialog.Header>
			<div><SourcePicker /></div>
			{#key `${kind} ${baseQuizId ?? ''}`}
				<GenerateForm
					projectId={project.projectId}
					{kind}
					materialIds={project.selected}
					{exerciseSets}
					models={project.models}
					{quizzes}
					{available}
					{baseQuizId}
					onSelectSources={(ids) => project.selectSources(ids)}
					onCreated={() => {
						onClose();
						return project.refresh();
					}}
				/>
			{/key}
		{/if}
	</Dialog.Content>
</Dialog.Root>
