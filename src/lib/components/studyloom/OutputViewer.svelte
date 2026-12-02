<script lang="ts">
	import { onMount } from 'svelte';
	import type { Attachment } from 'svelte/attachments';
	import { Copy, Download } from '@lucide/svelte';
	import type {
		ClaudeModel,
		LessonAnswer,
		Material,
		QuizAttempt,
		StudyOutput,
		StudyRun
	} from '#lib/domain.js';
	import Button from '#lib/components/ui/button/button.svelte';
	import { createPoller } from '#lib/polling.js';
	import { quizMarkdown } from '#lib/quiz-export.js';
	import { optionList } from '#lib/study-tools.js';
	import { api, copyText, dateLabel, downloadText, errorText, plural } from '#lib/ui.js';
	import Citations from './Citations.svelte';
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
		onChanged
	}: {
		outputId: string;
		materials: Material[];
		models: ClaudeModel[];
		/** Called after a rename, so lists show the new title. */
		onChanged: () => void | Promise<void>;
	} = $props();
	type OutputData = {
		output: StudyOutput;
		attempts: QuizAttempt[];
		runs: StudyRun[];
		answers: LessonAnswer[];
	};
	let data = $state.raw<OutputData | null>(null);
	let error = $state('');
	/** The audio summary's player, while it is on the page. */
	let player: HTMLAudioElement | undefined;
	const keepPlayer: Attachment<HTMLAudioElement> = (node) => {
		player = node;
		return () => {
			player = undefined;
		};
	};
	function duration(ms: number) {
		const seconds = Math.round(ms / 1000);
		return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
	}
	/** Plays an audio summary from where a chapter or part starts. */
	function playFrom(ms: number) {
		if (!player) return;
		player.currentTime = ms / 1000;
		void player.play().catch(() => {});
	}
	let exported = $derived.by(() => {
		if (!data) return '';
		const { title, quiz, content } = data.output;
		return quiz ? quizMarkdown(title, quiz) : content;
	});

	const poller = createPoller(async (interaction) => {
		error = '';
		try {
			data = await api<OutputData>(`/api/outputs/${outputId}`, { interaction });
			return data.attempts.some((attempt) => attempt.status === 'grading');
		} catch (cause) {
			error = errorText(cause);
			return false;
		}
	});
	async function renamed() {
		await Promise.all([poller.run(true), onChanged()]);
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
	{@const { output } = data}
	{@const quiz = output.kind === 'quiz'}
	{@const audioUrl = `/api/outputs/${output.id}/audio`}
	<article class={['space-y-6', output.kind !== 'lesson' && 'max-w-5xl']}>
		<div>
			<div class="flex items-start gap-2">
				<h2 class="min-w-0 text-xl leading-snug font-semibold break-words">{output.title}</h2>
				<RenameOutput outputId={output.id} title={output.title} onSaved={renamed} />
			</div>
			<p class="mt-2 text-xs break-words text-muted-foreground">
				{[
					dateLabel(output.createdAt),
					plural(output.materialIds.length, 'source'),
					...(output.audio ? [duration(output.audio.durationMs)] : [])
				].join(' · ')}
			</p>
			<dl class="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
				{#each optionList(output, models) as option (option.label)}
					<div class="flex min-w-0 gap-1.5">
						<dt class="shrink-0 text-muted-foreground">{option.label}</dt>
						<dd class="min-w-0 break-words">{option.value}</dd>
					</div>
				{/each}
			</dl>
		</div>
		{#if output.audio}
			{@const chapters = output.audio.chapters ?? []}
			<audio {@attach keepPlayer} controls preload="metadata" src={audioUrl} class="w-full"></audio>
			{#if chapters.length > 1}
				<nav aria-label="Audio chapters">
					<ol class="divide-y border text-sm">
						{#each chapters as chapter, c (chapter.startMs)}
							<li>
								<button
									type="button"
									class="w-full px-3 py-1.5 text-left hover:bg-muted/50"
									onclick={() => playFrom(chapter.startMs)}
								>
									{c + 1}. {chapter.title} ·
									<span class="text-muted-foreground tabular-nums">
										{duration(chapter.startMs)}
									</span>
								</button>
								{#if chapter.parts.length > 1}
									<ol class="pb-1 pl-6">
										{#each chapter.parts as part (part.startMs)}
											<li>
												<button
													type="button"
													class="w-full px-3 py-1 text-left text-xs hover:bg-muted/50"
													onclick={() => playFrom(part.startMs)}
												>
													{part.title} ·
													<span class="text-muted-foreground tabular-nums">
														{duration(part.startMs)}
													</span>
												</button>
											</li>
										{/each}
									</ol>
								{/if}
							</li>
						{/each}
					</ol>
				</nav>
			{/if}
		{/if}
		<div class="flex flex-wrap gap-2">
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
		</div>
		{#if output.kind === 'lesson'}
			{#key output.id}
				<LessonPlayer {output} answers={data.answers} {materials} onRefresh={() => poller.run()} />
			{/key}
		{:else if output.kind === 'session'}
			<StudySession {output} runs={data.runs} {materials} onRefresh={() => poller.run()} />
		{:else if quiz}
			<Attempt {output} attempts={data.attempts} {materials} onRefresh={() => poller.run()} />
		{:else}
			<Markdown text={output.content} class="leading-7" />
			<Citations projectId={output.projectId} citations={output.citations} {materials} />
		{/if}
	</article>
{/if}
