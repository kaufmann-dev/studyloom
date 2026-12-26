<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import {
		ArrowLeft,
		ArrowRight,
		Captions,
		Check,
		CircleHelp,
		Lightbulb,
		List,
		Pause,
		Play,
		RotateCcw
	} from '@lucide/svelte';
	import {
		chapterSections,
		lessonSections,
		type Answer,
		type LessonSection,
		type Material,
		type StudyOutput
	} from '#lib/domain.js';
	import Button from '#lib/components/ui/button/button.svelte';
	import * as NativeSelect from '#lib/components/ui/native-select/index.js';
	import { Progress } from '#lib/components/ui/progress/index.js';
	import * as Sheet from '#lib/components/ui/sheet/index.js';
	import { Spinner } from '#lib/components/ui/spinner/index.js';
	import { Switch } from '#lib/components/ui/switch/index.js';
	import { getProject } from '#lib/project.svelte.js';
	import { playOnClick } from '#lib/read-along.svelte.js';
	import { LessonSession, PLAYBACK_RATES } from '#lib/study/lesson.svelte.js';
	import { percent, plural } from '#lib/ui.js';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import LessonVoiceDialog from './LessonVoiceDialog.svelte';
	import LimitNotice from './LimitNotice.svelte';
	import Markdown from './Markdown.svelte';
	import QuestionCard from './QuestionCard.svelte';

	/**
	 * A lesson: chapters (divided into parts when they are large) and sections to move through
	 * freely or in order, each section explaining on slides before it asks its questions.
	 */
	let {
		output,
		answers,
		materials,
		onRefresh
	}: {
		output: StudyOutput;
		answers: Answer[];
		materials: Material[];
		/** Called when the voice was changed, so the page around the lesson shows it. */
		onRefresh: () => void | Promise<void>;
	} = $props();
	// The viewer keys this component by output, so the lesson never changes during its life.
	const session = untrack(
		() => new LessonSession(output.id, output.lesson!.lesson, answers, output.lesson!.voice ?? null)
	);
	const project = getProject();
	const { lesson } = session;
	/** Each chapter's parts with their sections, numbered within the chapter as the session does. */
	const outline = lesson.chapters.map((chapter) => {
		let next = 0;
		return {
			chapter,
			sections: chapterSections(chapter),
			parts: chapter.parts.map((part) => ({
				part,
				sections: part.sections.map((item) => ({ item, index: next++ }))
			}))
		};
	});
	let contentsOpen = $state(false);
	let confirmingReset = $state(false);
	let step = $derived(session.step);
	let section = $derived(session.section);
	let question = $derived(session.question);
	let answer = $derived(question && session.answerOf(question.id));
	/** The question on screen, as one try of it: trying again starts without the explanation. */
	let card = $derived(question ? `${question.id}:${session.retries}` : '');
	/** The tries whose worked explanation the learner asked for. */
	const explained = new SvelteSet<string>();
	let total = $derived(session.score(lessonSections(lesson)));
	/** The chapter above the section, and its part when the chapter is divided. */
	let place = $derived(
		`${step.chapter + 1}. ${session.chapter.title}` +
			(session.partCount > 1
				? ` · Part ${step.part + 1} of ${session.partCount}: ${session.part.title}`
				: '')
	);
	/** Sections with a question that is open or not fully right, to offer at the end. */
	let toRevisit = $derived(
		outline.flatMap((entry, c) =>
			entry.sections
				.map((item, s) => ({ chapter: c, section: s, item }))
				.filter(({ item }) =>
					item.questions.some((q) => session.answerOf(q.id)?.result.state !== 'correct')
				)
		)
	);
	const imageUrl = (id: string) => `/api/outputs/${output.id}/images/${id}`;
	/** Clicking a sentence of the shown narration plays the explanation from there. */
	const playSentence = playOnClick((index) => session.playFrom(index));
	const doneOf = (sections: LessonSection[]) =>
		sections.filter((item) => session.isDone(item)).length;

	function open(chapter: number, sectionIndex: number) {
		session.goTo(chapter, sectionIndex);
		contentsOpen = false;
	}
	function keys(event: KeyboardEvent) {
		const target = event.target as HTMLElement | null;
		// Arrow keys belong to whatever is being typed into or chosen from.
		if (target?.closest('input, textarea, select, [contenteditable], [role="dialog"]')) return;
		if (event.altKey || event.ctrlKey || event.metaKey) return;
		if (event.key === 'ArrowRight') session.next();
		else if (event.key === 'ArrowLeft') session.previous();
		else if (event.code === 'Space' && session.voice && !target?.closest('button, a, summary')) {
			// Space plays and pauses, unless it would press the control that has the focus.
			event.preventDefault();
			session.toggle();
		}
	}
	onDestroy(() => session.destroy());
</script>

<svelte:window onkeydown={keys} />

{#snippet sectionLink(c: number, s: number, item: LessonSection, here: boolean)}
	<li>
		<button
			type="button"
			class={[
				'flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted focus-visible:-outline-offset-2 pointer-coarse:min-h-11 pointer-coarse:items-center',
				here && 'bg-muted font-semibold'
			]}
			aria-current={here ? 'step' : undefined}
			onclick={() => open(c, s)}
		>
			<span class="mt-0.5 size-4 shrink-0">
				{#if session.isDone(item)}
					<Check class="size-4 text-success" aria-label="Done" />
				{/if}
			</span>
			<span class="min-w-0 break-words">{item.title}</span>
		</button>
	</li>
{/snippet}

{#snippet scoreOf(sections: LessonSection[])}
	{const score = $derived(session.score(sections))}
	<span class="shrink-0 text-muted-foreground tabular-nums">
		{score.questions ? percent(score.score) : 'No questions'}
	</span>
{/snippet}

{#snippet contents()}
	<div class="space-y-4">
		<div class="space-y-1.5">
			<Progress
				value={session.questionCount ? (session.answeredCount / session.questionCount) * 100 : 0}
				aria-label="Questions answered"
			/>
			<p class="text-xs text-muted-foreground">
				{session.answeredCount} of {plural(session.questionCount, 'question')} answered
			</p>
		</div>
		<nav aria-label="Lesson contents" class="space-y-1">
			{#each outline as { chapter, sections, parts }, c (chapter.id)}
				{const current = $derived(!session.finished && step.chapter === c)}
				<details open={current}>
					<summary class="cursor-pointer py-1.5 text-sm font-medium">
						{c + 1}. {chapter.title}
						<span class="ml-1 text-xs font-normal text-muted-foreground tabular-nums">
							{doneOf(sections)}/{sections.length}
						</span>
					</summary>
					<ul class="mb-2">
						{#if parts.length > 1}
							{#each parts as { part, sections: items }, p (part.id)}
								{const partSections = $derived(items.map(({ item }) => item))}
								<li>
									<p
										class="flex items-baseline justify-between gap-2 px-3 pt-2 pb-1 text-xs font-medium text-muted-foreground"
									>
										<span class="min-w-0 break-words">Part {p + 1} · {part.title}</span>
										<span class="shrink-0 tabular-nums">
											{doneOf(partSections)}/{partSections.length}
										</span>
									</p>
									<ul>
										{#each items as { item, index } (item.id)}
											{@render sectionLink(c, index, item, current && step.section === index)}
										{/each}
									</ul>
								</li>
							{/each}
						{:else}
							{#each sections as item, s (item.id)}
								{@render sectionLink(c, s, item, current && step.section === s)}
							{/each}
						{/if}
					</ul>
				</details>
			{/each}
		</nav>
		<div class="flex flex-col items-start gap-1">
			<LessonVoiceDialog
				outputId={output.id}
				voice={session.voice}
				onVoice={(voice) => {
					session.setVoice(voice);
					void onRefresh();
				}}
				onQueued={async () => {
					await Promise.all([project.refresh(), onRefresh()]);
				}}
			/>
			<Button variant="secondary" size="sm" onclick={() => (confirmingReset = true)}>
				<RotateCcw />Start over
			</Button>
		</div>
	</div>
{/snippet}

{#snippet audio()}
	{#if session.voice}
		<div class="flex flex-wrap items-center gap-2">
			<Button
				variant="soft"
				size="sm"
				disabled={session.preparing || !session.clipKey}
				onclick={() => session.toggle()}
			>
				{#if session.preparing}
					<Spinner class="size-4" role="presentation" />Preparing…
				{:else if session.playing}
					<Pause />Pause
				{:else}
					<Play />Play
				{/if}
			</Button>
			<Button
				variant="secondary"
				size="sm"
				disabled={session.preparing || !session.clipKey}
				onclick={() => session.play()}
			>
				<RotateCcw />Replay
			</Button>
			<NativeSelect.Root
				size="sm"
				aria-label="Playback speed"
				bind:value={() => String(session.rate), (next) => session.setRate(Number(next))}
			>
				{#each PLAYBACK_RATES as rate (rate)}
					<NativeSelect.Option value={String(rate)}>{rate}×</NativeSelect.Option>
				{/each}
			</NativeSelect.Root>
			{#if step.kind === 'beat'}
				<label class="flex items-center gap-2 text-sm">
					<Switch bind:checked={() => session.autoplay, (next) => session.setAutoplay(next)} />
					Autoplay
				</label>
				<Button
					variant="secondary"
					size="sm"
					aria-pressed={session.showText}
					onclick={() => session.setShowText(!session.showText)}
				>
					<Captions />{session.showText ? 'Hide text' : 'Show text'}
				</Button>
			{/if}
		</div>
		{#if session.voiceLimit}
			<LimitNotice
				limit={session.voiceLimit}
				note={step.kind === 'beat'
					? 'The narration is shown as text. Play tries again.'
					: 'The notes are shown on the question. Play tries again.'}
			/>
		{:else if session.audioError}
			<p role="alert" class="text-sm text-destructive">{session.audioError}</p>
		{/if}
	{/if}
{/snippet}

<div class="grid grid-cols-1 items-start gap-10 lg:grid-cols-[280px_minmax(0,1fr)]">
	<aside class="hidden lg:block" aria-label="Lesson contents">{@render contents()}</aside>
	<div class="min-w-0 space-y-6">
		<Sheet.Root bind:open={contentsOpen}>
			<Sheet.Trigger>
				{#snippet child({ props })}
					<Button {...props} variant="secondary" size="sm" class="lg:hidden">
						<List />Contents
					</Button>
				{/snippet}
			</Sheet.Trigger>
			<Sheet.Content side="left" class="overflow-y-auto">
				<Sheet.Header><Sheet.Title>Contents</Sheet.Title></Sheet.Header>
				<div class="px-4 pb-6">{@render contents()}</div>
			</Sheet.Content>
		</Sheet.Root>
		{#if session.finished}
			<section class="space-y-6" aria-labelledby="lesson-summary">
				<div>
					<h3 id="lesson-summary" class="text-lg font-semibold">You reached the end</h3>
					{#if total.questions}
						<p class="mt-1 text-sm text-muted-foreground">
							{percent(total.score)} right across {plural(session.questionCount, 'question')}.
						</p>
					{/if}
				</div>
				{#if total.questions}
					<ul class="space-y-2">
						{#each outline as { chapter, sections, parts }, c (chapter.id)}
							<li class="rounded-lg bg-card px-4 py-2.5 text-sm">
								<div class="flex items-center justify-between gap-3">
									<span class="min-w-0 truncate">{c + 1}. {chapter.title}</span>
									{@render scoreOf(sections)}
								</div>
								{#if parts.length > 1}
									<ul class="mt-1.5 space-y-1 pl-4">
										{#each parts as { part, sections: items }, p (part.id)}
											<li class="flex items-center justify-between gap-3 text-xs">
												<span class="min-w-0 truncate text-muted-foreground">
													Part {p + 1} · {part.title}
												</span>
												{@render scoreOf(items.map(({ item }) => item))}
											</li>
										{/each}
									</ul>
								{/if}
							</li>
						{/each}
					</ul>
				{/if}
				{#if toRevisit.length}
					<div class="space-y-2">
						<h4 class="text-base font-semibold">Worth another look</h4>
						<ul class="flex flex-wrap gap-2">
							{#each toRevisit as entry (entry.item.id)}
								<li>
									<Button
										variant="secondary"
										size="sm"
										class="h-auto min-h-8 max-w-full py-1.5 whitespace-normal"
										onclick={() => open(entry.chapter, entry.section)}
									>
										{entry.item.title}
									</Button>
								</li>
							{/each}
						</ul>
					</div>
				{/if}
				<Button variant="secondary" onclick={session.previous}><ArrowLeft />Back</Button>
			</section>
		{:else}
			<header class="space-y-2">
				<p class="text-xs text-muted-foreground">{place}</p>
				<h3 class="text-lg leading-snug font-semibold">{section.title}</h3>
				<div class="flex flex-wrap gap-1" role="group" aria-label="Steps of this section">
					{#each session.sectionSteps as item (item.position)}
						{const active = $derived(item.position === session.position)}
						<button
							type="button"
							class={[
								'flex h-8 min-w-8 items-center justify-center rounded-full px-2 text-xs font-medium tabular-nums pointer-coarse:h-11 pointer-coarse:min-w-11',
								active
									? 'bg-primary-soft text-primary-soft-foreground'
									: 'text-muted-foreground hover:bg-muted hover:text-foreground'
							]}
							aria-current={active ? 'step' : undefined}
							aria-label={item.step.kind === 'beat'
								? `Slide ${item.step.index + 1}`
								: `Question ${item.step.index + 1}`}
							onclick={() => session.goToStep(item.position)}
						>
							{#if item.step.kind === 'beat'}
								{item.step.index + 1}
							{:else}
								<CircleHelp class="size-3.5" />
							{/if}
						</button>
					{/each}
				</div>
			</header>
			{#if step.kind === 'beat'}
				{const beat = $derived(section.beats[step.index])}
				{#key beat.id}
					<div class="space-y-5">
						{#if beat.slide.kind === 'image'}
							<figure class="space-y-2">
								<img
									src={imageUrl(beat.slide.image)}
									alt={beat.slide.caption}
									class="max-h-[60dvh] w-full rounded-lg bg-white object-contain"
								/>
								{#if beat.slide.caption}
									<figcaption class="text-xs text-muted-foreground">
										{beat.slide.caption}
									</figcaption>
								{/if}
							</figure>
						{:else}
							<div class="rounded-lg bg-card p-6">
								<Markdown text={beat.slide.markdown} outputId={output.id} class="text-base" />
							</div>
						{/if}
						{@render audio()}
						{#if !session.voice || session.showText || session.voiceLimit}
							<!-- Once the explanation is loaded, the sentence being spoken is highlighted and a
								click plays from a sentence. Svelte drops whitespace at a block's edges; the space
								before each later sentence lets lines wrap between sentences. -->
							<p class="max-w-3xl text-base leading-relaxed" {@attach playSentence}>
								{#if session.sentences.length}
									{#each session.sentences as sentence, s (sentence)}
										{s ? ' ' : ''}<span
											data-unit={s}
											aria-current={session.spoken === s ? 'true' : undefined}
											class={[
												'cursor-pointer rounded-xs box-decoration-clone',
												session.spoken === s ? 'bg-primary-soft' : 'hover:bg-muted'
											]}
										>
											{sentence.text}
										</span>
									{/each}
								{:else}
									{beat.narration}
								{/if}
							</p>
						{/if}
					</div>
				{/key}
			{:else if question}
				{#key card}
					<QuestionCard
						{question}
						bind:values={
							() => session.valuesOf(question.id), (next) => session.setDraft(question.id, next)
						}
						grade={answer?.result}
						locked={Boolean(answer) || session.busy === question.id}
						explained={explained.has(card)}
						heading={`Question ${step.index + 1} of ${section.questions.length}`}
						outputId={output.id}
						projectId={output.projectId}
						{materials}
					/>
				{/key}
				<!-- The tutor speaks only about mistakes and written answers; the card shows the same notes. -->
				{#if session.clipKey}{@render audio()}{/if}
				{#if session.gradingLimit}
					<LimitNotice limit={session.gradingLimit} note="Try the question again then." />
				{:else if session.error}
					<p role="alert" class="text-sm text-destructive">{session.error}</p>
				{/if}
			{/if}
			<div class="flex flex-wrap items-center gap-2 pt-2">
				<Button variant="secondary" disabled={session.position === 0} onclick={session.previous}>
					<ArrowLeft />Back
				</Button>
				{#if question && !answer}
					<Button disabled={session.busy === question.id} onclick={() => session.submit(question)}>
						{session.busy === question.id ? 'Checking…' : 'Check'}
					</Button>
					{#if !explained.has(card)}
						<Button variant="soft" onclick={() => explained.add(card)}>
							<Lightbulb />Explain answer
						</Button>
					{/if}
					<Button variant="secondary" onclick={session.next}>Skip<ArrowRight /></Button>
				{:else}
					{#if question && answer?.status !== 'grading'}
						<Button variant="soft" onclick={() => session.retry(question)}>
							<RotateCcw />Try again
						</Button>
					{/if}
					{#if question && !explained.has(card)}
						<Button variant="soft" onclick={() => explained.add(card)}>
							<Lightbulb />Explain answer
						</Button>
					{/if}
					<Button onclick={session.next}>Continue<ArrowRight /></Button>
				{/if}
			</div>
		{/if}
	</div>
</div>

<ConfirmDialog
	bind:open={confirmingReset}
	title="Start this lesson over?"
	description="Your answers to all its questions are removed."
	confirmLabel="Start over"
	onConfirm={session.reset.bind(session)}
/>
