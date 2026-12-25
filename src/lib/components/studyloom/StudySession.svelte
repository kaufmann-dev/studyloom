<script lang="ts">
	import { onDestroy } from 'svelte';
	import { GraduationCap } from '@lucide/svelte';
	import {
		planSittings,
		type Material,
		type Sitting,
		type StudyOutput,
		type StudyRun
	} from '#lib/domain.js';
	import Button from '#lib/components/ui/button/button.svelte';
	import { TutorSession } from '#lib/study/tutor.svelte.js';
	import Citations from './Citations.svelte';
	import Markdown from './Markdown.svelte';
	import StudyPlayer from './StudyPlayer.svelte';
	import StudyRunView from './StudyRun.svelte';

	/**
	 * A spoken study session, taken one sitting at a time: each part of a chapter is a sitting with
	 * runs of its own.
	 */
	let {
		output,
		runs,
		materials,
		onRefresh
	}: {
		output: StudyOutput;
		runs: StudyRun[];
		materials: Material[];
		onRefresh: () => void;
	} = $props();
	let tutor = $state.raw<TutorSession | null>(null);
	/** The sitting the tutor runs, by its index in `sittings`. */
	let studying = $state(0);
	let plan = $derived(output.study!.plan);
	let sittings = $derived(planSittings(plan));
	/** Each sitting with its runs, newest first as they arrive. */
	let entries = $derived(
		sittings.map((sitting, index) => {
			const own = runs.filter((run) => run.partIndex === index);
			return { sitting, index, runs: own, newest: own[0] };
		})
	);
	let chapters = $derived(
		plan.chapters.map((chapter, c) => ({
			chapter,
			entries: entries.filter((entry) => entry.sitting.chapter === c)
		}))
	);
	let open = $derived(runs.find((run) => run.status === 'active'));
	let live = $derived(tutor !== null && tutor.phase !== 'complete' && tutor.phase !== 'stopped');

	type Entry = (typeof entries)[number];
	const nameOf = (sitting: Sitting) =>
		sitting.divided
			? `${sitting.chapter + 1}. ${sitting.chapterTitle} · Part ${sitting.part + 1}: ${sitting.title}`
			: `${sitting.chapter + 1}. ${sitting.chapterTitle}`;
	/** How far the sitting's newest run got: the segments it holds an answer to. */
	function progress({ sitting, newest }: Entry) {
		if (newest?.status === 'complete') return 'Finished';
		const answered = (newest?.answers ?? [])
			.map((answer) => answer.segmentIndex)
			.filter(
				(segment, i, all) =>
					segment >= sitting.first && segment < sitting.end && all.indexOf(segment) === i
			).length;
		return `${answered} of ${sitting.end - sitting.first} answered`;
	}

	function start(index: number) {
		tutor?.dispose();
		const session = new TutorSession(onRefresh);
		tutor = session;
		studying = index;
		void session.start(output.id, index);
	}
	onDestroy(() => tutor?.dispose());
</script>

{#snippet microphoneNote()}
	<p class="text-xs text-muted-foreground">
		Uses your microphone while you answer. Your answers are transcribed; the audio is not kept.
	</p>
{/snippet}

{#snippet sittingRow(entry: Entry, label: string)}
	{const action = $derived(entry.newest?.status === 'active' ? 'Resume' : 'Start')}
	<div
		class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg bg-card py-2 pr-2 pl-4"
	>
		<div class="min-w-0">
			<p class="text-sm font-medium break-words">{label}</p>
			<p class="text-xs text-muted-foreground">{progress(entry)}</p>
		</div>
		<Button
			size="sm"
			variant={action === 'Resume' ? 'default' : 'soft'}
			aria-label={`${action} ${label}`}
			onclick={() => start(entry.index)}
		>
			<GraduationCap />{action}
		</Button>
	</div>
{/snippet}

{#if tutor}
	<StudyPlayer {tutor} onResume={() => start(studying)} />
{/if}
{#if sittings.length === 1}
	{#if !tutor}
		<div class="space-y-2">
			<Button size="lg" onclick={() => start(0)}>
				<GraduationCap />{open ? 'Resume session' : 'Start session'}
			</Button>
			{@render microphoneNote()}
		</div>
	{/if}
{:else if !live}
	<section class="space-y-3" aria-labelledby="session-sittings">
		<h3 id="session-sittings" class="text-base font-semibold">Chapters</h3>
		<ol class="space-y-2">
			{#each chapters as { chapter, entries: items }, c (items[0].sitting.first)}
				<li>
					{#if items.length > 1}
						<p class="pt-3 pb-2 text-sm font-medium">{c + 1}. {chapter.title}</p>
						<ol class="space-y-2">
							{#each items as item (item.sitting.first)}
								<li>
									{@render sittingRow(
										item,
										`Part ${item.sitting.part + 1} · ${item.sitting.title}`
									)}
								</li>
							{/each}
						</ol>
					{:else}
						{@render sittingRow(items[0], `${c + 1}. ${chapter.title}`)}
					{/if}
				</li>
			{/each}
		</ol>
		{@render microphoneNote()}
	</section>
{/if}
{#if runs.length}
	<section class="space-y-3">
		<h3 class="text-base font-semibold">Your runs</h3>
		{#if sittings.length === 1}
			{#each runs as run (run.id)}
				<StudyRunView {run} {plan} projectId={output.projectId} {materials} />
			{/each}
		{:else}
			{#each entries.filter((entry) => entry.runs.length) as entry (entry.sitting.first)}
				<div class="space-y-2">
					<h4 class="text-xs font-medium text-muted-foreground">{nameOf(entry.sitting)}</h4>
					{#each entry.runs as run (run.id)}
						<StudyRunView {run} {plan} projectId={output.projectId} {materials} />
					{/each}
				</div>
			{/each}
		{/if}
	</section>
{/if}
<details class="rounded-lg bg-card p-4">
	<summary class="cursor-pointer text-sm font-medium">Session plan</summary>
	<Markdown text={output.content} class="mt-4 max-w-3xl text-base leading-7" />
	<Citations projectId={output.projectId} citations={output.citations} {materials} />
</details>
