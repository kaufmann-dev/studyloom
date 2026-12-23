<script lang="ts">
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import { Copy, Download, Sparkles, Trash2 } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import type {
		ClaudeModel,
		Answer,
		Material,
		OutputSummary,
		QuizAttempt,
		StudyOutput,
		StudyRun
	} from '#lib/domain.js';
	import Button from '#lib/components/ui/button/button.svelte';
	import { createPoller } from '#lib/polling.js';
	import { quizMarkdown } from '#lib/quiz-export.js';
	import { playingTime } from '#lib/sources.js';
	import { optionList } from '#lib/study-tools.js';
	import { api, copyText, dateLabel, downloadText, errorText, plural } from '#lib/ui.js';
	import AudioSummary from './AudioSummary.svelte';
	import Citations from './Citations.svelte';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import LessonPlayer from './LessonPlayer.svelte';
	import ErrorAlert from './ErrorAlert.svelte';
	import Markdown from './Markdown.svelte';
	import Attempt from './QuizAttempt.svelte';
	import RenameOutput from './RenameOutput.svelte';
	import StudySession from './StudySession.svelte';

	let {
		outputId,
		materials,
		models,
		outputs,
		onCreateSimilar,
		onChanged,
		onDeleted
	}: {
		outputId: string;
		materials: Material[];
		models: ClaudeModel[];
		/** The project's study tools, which options may name. */
		outputs: OutputSummary[];
		/** Opens the creation of a new quiz modeled on this one. */
		onCreateSimilar: (output: StudyOutput) => void;
		/** Called after a rename, so lists show the new title. */
		onChanged: () => void | Promise<void>;
		/** Called after the study tool is deleted, to leave its page. */
		onDeleted: () => void | Promise<void>;
	} = $props();
	type OutputData = {
		output: StudyOutput;
		attempts: QuizAttempt[];
		runs: StudyRun[];
		answers: Answer[];
	};
	let data = $state.raw<OutputData | null>(null);
	let error = $state('');
	let confirmingDelete = $state(false);
	let exported = $derived.by(() => {
		if (!data) return '';
		const { title, quiz, content } = data.output;
		return quiz ? quizMarkdown(title, quiz) : content;
	});

	const poller = createPoller(async (interaction) => {
		error = '';
		try {
			data = await api<OutputData>(`/api/outputs/${outputId}`, { interaction });
			return data.attempts.some((attempt) =>
				attempt.answers.some((answer) => answer.status === 'grading')
			);
		} catch (cause) {
			error = errorText(cause);
			return false;
		}
	});
	async function renamed() {
		await Promise.all([poller.run(true), onChanged()]);
	}
	async function remove(title: string) {
		await api(`/api/outputs/${outputId}`, { method: 'DELETE' });
		poller.stop();
		toast.success(`Deleted “${title}”.`);
		await onDeleted();
	}
	onMount(() => {
		void poller.run(true);
		return poller.stop;
	});
</script>

<ErrorAlert message={error} onRetry={() => poller.run(true)} />
{#if !data}
	{#if !error}<p role="status" class="text-sm text-muted-foreground">Loading study tool…</p>{/if}
{:else}
	{const { output } = $derived(data)}
	{const quiz = $derived(output.kind === 'quiz')}
	{const audioUrl = $derived(`/api/outputs/${output.id}/audio`)}
	<article
		class={['space-y-6', output.kind !== 'lesson' && output.kind !== 'audio' && 'max-w-5xl']}
	>
		<div>
			<div class="flex items-start gap-2">
				<h2 class="min-w-0 text-xl leading-snug font-semibold break-words">{output.title}</h2>
				<RenameOutput outputId={output.id} title={output.title} onSaved={renamed} />
			</div>
			<p class="mt-2 text-xs break-words text-muted-foreground">
				{[
					dateLabel(output.createdAt),
					plural(output.materialIds.length, 'source'),
					...(output.audio ? [playingTime(output.audio.durationMs)] : [])
				].join(' · ')}
			</p>
			<dl class="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
				{#each optionList(output, models, outputs) as option (option.label)}
					<div class="flex min-w-0 gap-1.5">
						<dt class="shrink-0 text-muted-foreground">{option.label}</dt>
						<dd class="min-w-0 break-words">
							{#if option.outputId}
								<a
									class="underline underline-offset-4 hover:text-primary-ink"
									href={resolve('/projects/[id]/outputs/[outputId]', {
										id: output.projectId,
										outputId: option.outputId
									})}
								>
									{option.value}
								</a>
							{:else}
								{option.value}
							{/if}
						</dd>
					</div>
				{/each}
			</dl>
		</div>
		<div class="flex flex-wrap gap-2">
			{#if quiz}
				<Button variant="outline" size="sm" onclick={() => onCreateSimilar(output)}>
					<Sparkles />Create similar quiz
				</Button>
			{/if}
			{#if output.audio}
				<Button variant="outline" size="sm" href={`${audioUrl}?download`}>
					<Download />Download MP3
				</Button>
			{/if}
			<Button variant="outline" size="sm" onclick={() => copyText(exported)}>
				<Copy />{quiz ? 'Copy with answers' : 'Copy'}
			</Button>
			<Button
				variant="outline"
				size="sm"
				onclick={() => downloadText(`${output.title}.md`, exported)}
			>
				<Download />{quiz
					? 'Download with answers'
					: output.audio
						? 'Download transcript'
						: output.study
							? 'Download plan'
							: output.lesson
								? 'Download contents'
								: 'Download Markdown'}
			</Button>
			<Button variant="ghost" size="sm" onclick={() => (confirmingDelete = true)}>
				<Trash2 />Delete
			</Button>
		</div>
		{#if output.kind === 'lesson'}
			{#key output.id}
				<LessonPlayer {output} answers={data.answers} {materials} onRefresh={() => poller.run()} />
			{/key}
		{:else if output.kind === 'session'}
			<StudySession {output} runs={data.runs} {materials} onRefresh={() => poller.run()} />
		{:else if quiz}
			<Attempt {output} attempts={data.attempts} {materials} onRefresh={() => poller.run()} />
		{:else if output.audio}
			{#key output.id}
				<AudioSummary {output} audio={output.audio} {materials} />
			{/key}
		{:else}
			<Markdown text={output.content} class="leading-7" />
			<Citations projectId={output.projectId} citations={output.citations} {materials} />
		{/if}
	</article>
	<ConfirmDialog
		bind:open={confirmingDelete}
		title={`Delete “${output.title}”?`}
		description="The study tool, your answers and its pictures and audio are removed permanently."
		onConfirm={() => remove(output.title)}
	/>
{/if}
