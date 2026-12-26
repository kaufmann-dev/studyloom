<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod, zodClient } from 'sveltekit-superforms/adapters/zod4';
	import { Sparkles } from '@lucide/svelte';
	import {
		AUDIO_STYLES,
		COVERAGES,
		QUESTION_SOURCES,
		QUESTION_STYLES,
		QUESTION_STYLE_NAMES,
		VOICE_MODES,
		asksSourceExercises,
		generationInput,
		DEFAULT_MODEL,
		type QuestionSource,
		type QuestionStyle,
		type StudyOutput,
		type ClaudeModel,
		type ExerciseSetCount,
		type OutputSummary,
		type SpeechModel,
		type Voice
	} from '#lib/domain.js';
	import Button from '#lib/components/ui/button/button.svelte';
	import { Checkbox } from '#lib/components/ui/checkbox/index.js';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import * as Form from '#lib/components/ui/form/index.js';
	import * as NativeSelect from '#lib/components/ui/native-select/index.js';
	import { Switch } from '#lib/components/ui/switch/index.js';
	import { STUDY_TOOLS } from '#lib/study-tools.js';
	import { api, dateLabel, errorText, plural } from '#lib/ui.js';
	import ErrorAlert from './ErrorAlert.svelte';
	import ModelSelect, { availableModel } from './ModelSelect.svelte';

	/** The options for creating one kind of study tool; the result arrives through the job list. */
	let {
		projectId,
		kind,
		materialIds,
		exerciseSets,
		models,
		quizzes,
		available,
		baseQuizId,
		onSelectSources,
		onCreated
	}: {
		projectId: string;
		kind: StudyOutput['kind'];
		materialIds: string[];
		/** The sets of exercises the selected sources contain. */
		exerciseSets: ExerciseSetCount[];
		models: ClaudeModel[];
		/** The project's quizzes, newest first: what a new quiz can be modeled on. */
		quizzes: OutputSummary[];
		/** The ids of the sources that can be selected. */
		available: string[];
		/** A quiz to model the new one on from the start. */
		baseQuizId?: string;
		/** Replaces the selected sources. */
		onSelectSources: (materialIds: string[]) => void;
		/** Called once the job is queued. */
		onCreated: () => void | Promise<void>;
	} = $props();
	const schema = generationInput.pick({
		modelId: true,
		coverage: true,
		questionStyles: true,
		questionSource: true,
		baseQuizId: true,
		perBaseQuestion: true,
		sourceFigures: true,
		exerciseSets: true,
		voiceId: true,
		learnerVoiceId: true,
		speechModelId: true,
		audioStyle: true,
		voiceMode: true,
		illustrations: true
	});
	const editor = superForm(
		defaults(
			{
				modelId: DEFAULT_MODEL,
				coverage: 'standard',
				questionStyles: [...QUESTION_STYLE_NAMES],
				questionSource: untrack(() => (baseQuizId ? 'modeled' : 'both')),
				baseQuizId: untrack(() => baseQuizId ?? ''),
				perBaseQuestion: 1,
				sourceFigures: true,
				exerciseSets: [],
				voiceId: '',
				learnerVoiceId: '',
				speechModelId: '',
				audioStyle: 'narration',
				voiceMode: 'off',
				illustrations: false
			},
			zod(schema)
		),
		{
			validators: zodClient(schema),
			SPA: true,
			id: untrack(() => `${kind}-generator-${projectId}`)
		}
	);
	const { form } = editor;
	let busy = $state(false);
	let error = $state('');
	let copy = $derived(STUDY_TOOLS[kind]);
	let exercises = $derived(exerciseSets.reduce((sum, set) => sum + set.exercises, 0));
	/**
	 * Only a quiz asks nothing but the sources' exercises, and only when the sources have some; only
	 * a quiz is modeled on another, and only when the project has one.
	 */
	let questionSource = $derived<QuestionSource>(
		($form.questionSource === 'sources' && !(kind === 'quiz' && exercises > 0)) ||
			($form.questionSource === 'modeled' && !(kind === 'quiz' && quizzes.length > 0))
			? 'both'
			: $form.questionSource
	);
	let modeled = $derived(questionSource === 'modeled');
	/** Coverage and question types decide nothing when the questions follow exercises or a quiz. */
	let fixedQuestions = $derived(questionSource === 'sources' || modeled);
	/** Whether questions come from the sources' exercises, so their sets can be chosen. */
	let asksExercises = $derived(
		(kind === 'quiz' || kind === 'lesson') && asksSourceExercises(questionSource) && exercises > 0
	);
	/** The quiz chosen as base while it exists, otherwise the newest. */
	let baseQuiz = $derived(quizzes.find((quiz) => quiz.id === $form.baseQuizId) ?? quizzes[0]);
	/** The base quiz's sources that can still be selected. */
	let baseSources = $derived(baseQuiz?.materialIds.filter((id) => available.includes(id)) ?? []);
	let otherSources = $derived(
		baseSources.length > 0 &&
			(baseSources.length !== materialIds.length ||
				baseSources.some((id) => !materialIds.includes(id)))
	);
	/** The sets left out; a set added by selecting more sources starts chosen. */
	let leftOut = $state<string[]>([]);
	let chosenSets = $derived(
		exerciseSets.map((set) => set.name).filter((name) => !leftOut.includes(name))
	);

	type SpeechCatalog = { voices: Voice[]; models: SpeechModel[] };
	let catalog = $state.raw<SpeechCatalog | null>(null);
	let catalogError = $state('');
	/** The saved choice while ElevenLabs still offers it, otherwise the first one listed. */
	function offered(ids: string[], preferred: string) {
		return ids.includes(preferred) ? preferred : (ids[0] ?? '');
	}
	let voiceId = $derived(
		offered(catalog?.voices.map((voice) => voice.voiceId) ?? [], $form.voiceId)
	);
	let spoken = $derived(
		kind === 'audio' || kind === 'session' || (kind === 'lesson' && $form.voiceMode !== 'off')
	);
	/** Whether illustrations can be generated: the server has a Gemini key. */
	let canIllustrate = $state(false);
	let dialogue = $derived(kind === 'audio' && $form.audioStyle === 'dialogue');
	/** The learner needs a voice of their own, so the tutor's voice is not offered. */
	let learnerVoices = $derived(catalog?.voices.filter((voice) => voice.voiceId !== voiceId) ?? []);
	let learnerVoiceId = $derived(
		offered(
			learnerVoices.map((voice) => voice.voiceId),
			$form.learnerVoiceId
		)
	);
	let speechModelId = $derived(
		offered(catalog?.models.map((model) => model.modelId) ?? [], $form.speechModelId)
	);
	let ready = $derived(
		(!spoken || Boolean(voiceId && speechModelId && (!dialogue || learnerVoiceId))) &&
			(!asksExercises || chosenSets.length > 0)
	);
	async function loadCatalog() {
		catalogError = '';
		try {
			catalog = await api<SpeechCatalog>('/api/speech');
		} catch (cause) {
			catalogError = errorText(cause);
		}
	}
	onMount(() => {
		if (kind === 'audio' || kind === 'session') void loadCatalog();
		if (kind === 'lesson')
			void api<{ available: boolean }>('/api/illustrations')
				.then((result) => (canIllustrate = result.available))
				.catch(() => {});
	});

	async function generate(event: SubmitEvent) {
		event.preventDefault();
		if (busy || !ready || !(await editor.validateForm({ update: true })).valid) return;
		if (!materialIds.length) {
			error = 'Select at least one ready source.';
			return;
		}
		busy = true;
		error = '';
		try {
			await api(`/api/projects/${projectId}/generate`, {
				body: {
					...$form,
					questionSource,
					baseQuizId: modeled && baseQuiz ? baseQuiz.id : '',
					perBaseQuestion: modeled ? $form.perBaseQuestion : 1,
					exerciseSets: asksExercises ? chosenSets : [],
					modelId: availableModel(models, $form.modelId),
					voiceId,
					learnerVoiceId: dialogue ? learnerVoiceId : '',
					speechModelId,
					kind,
					materialIds
				}
			});
			toast.success(
				`Creating your ${copy.one}. It appears among your study tools when it is ready.`
			);
			await onCreated();
		} catch (cause) {
			error = errorText(cause);
		} finally {
			busy = false;
		}
	}
</script>

<form onsubmit={generate} class="space-y-4" novalidate>
	<Form.Field form={editor} name="modelId">
		<Form.Control>
			{#snippet children({ props })}
				<Form.Label>{kind === 'audio' ? 'Script model' : 'Model'}</Form.Label>
				<ModelSelect {...props} {models} bind:value={$form.modelId} disabled={busy} />
			{/snippet}
		</Form.Control>
		{#if kind === 'session'}
			<Form.Description>Plans the session and gives the live feedback.</Form.Description>
		{/if}
		<Form.FieldErrors />
	</Form.Field>
	{#if kind === 'quiz' || kind === 'lesson'}
		<Form.Field form={editor} name="questionSource">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>Questions</Form.Label>
					<NativeSelect.Root
						{...props}
						class="w-full"
						bind:value={
							() => questionSource, (next) => ($form.questionSource = next as QuestionSource)
						}
						disabled={busy}
					>
						{#each Object.entries(QUESTION_SOURCES) as [value, source] (value)}
							{#if value === 'sources'}
								{#if kind === 'quiz'}
									<NativeSelect.Option {value} disabled={!exercises}>
										{source.label} · {exercises
											? plural(exercises, 'exercise')
											: 'none in the selected sources'}
									</NativeSelect.Option>
								{/if}
							{:else if value === 'modeled'}
								{#if kind === 'quiz'}
									<NativeSelect.Option {value} disabled={!quizzes.length}>
										{quizzes.length ? source.label : `${source.label} · no quiz yet`}
									</NativeSelect.Option>
								{/if}
							{:else}
								<NativeSelect.Option {value}>{source.label}</NativeSelect.Option>
							{/if}
						{/each}
					</NativeSelect.Root>
				{/snippet}
			</Form.Control>
			<Form.Description>{QUESTION_SOURCES[questionSource].hint}</Form.Description>
			<Form.FieldErrors />
		</Form.Field>
	{/if}
	{#if modeled}
		<Form.Field form={editor} name="baseQuizId">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>Base quiz</Form.Label>
					<NativeSelect.Root
						{...props}
						class="w-full"
						bind:value={() => baseQuiz?.id ?? '', (next) => ($form.baseQuizId = next)}
						disabled={busy}
					>
						{#each quizzes as quiz (quiz.id)}
							<NativeSelect.Option value={quiz.id}>
								{quiz.title} · {dateLabel(quiz.createdAt)}
							</NativeSelect.Option>
						{/each}
					</NativeSelect.Root>
				{/snippet}
			</Form.Control>
			{#if otherSources}
				<Form.Description>
					It was made from other sources than the ones selected.
					<Button
						variant="link"
						size="sm"
						class="h-auto p-0"
						disabled={busy}
						onclick={() => onSelectSources(baseSources)}
					>
						Select its sources
					</Button>
				</Form.Description>
			{/if}
			<Form.FieldErrors />
		</Form.Field>
		<Form.Field form={editor} name="perBaseQuestion">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>Questions per base question</Form.Label>
					<NativeSelect.Root
						{...props}
						class="w-full"
						bind:value={
							() => String($form.perBaseQuestion), (next) => ($form.perBaseQuestion = Number(next))
						}
						disabled={busy}
					>
						<NativeSelect.Option value="1">1 · As many as the base quiz</NativeSelect.Option>
						<NativeSelect.Option value="2">2 · Twice as many</NativeSelect.Option>
						<NativeSelect.Option value="3">3 · Three times as many</NativeSelect.Option>
					</NativeSelect.Root>
				{/snippet}
			</Form.Control>
			<Form.Description>
				Questions on the same base question follow one another, each asking something else.
			</Form.Description>
			<Form.FieldErrors />
		</Form.Field>
	{/if}
	{#if asksExercises}
		<Form.Fieldset form={editor} name="exerciseSets" class="space-y-2">
			<Form.Legend>Exercise sets</Form.Legend>
			{#each exerciseSets as set (set.name)}
				<Form.Control>
					{#snippet children({ props })}
						<div class="flex items-center gap-2">
							<Checkbox
								{...props}
								value={set.name}
								disabled={busy}
								checked={!leftOut.includes(set.name)}
								onCheckedChange={(checked) =>
									(leftOut = checked
										? leftOut.filter((name) => name !== set.name)
										: [...leftOut, set.name])}
							/>
							<Form.Label class="font-normal">
								{set.name} · {plural(set.exercises, 'exercise')}
							</Form.Label>
						</div>
					{/snippet}
				</Form.Control>
			{/each}
			<Form.Description class={[!chosenSets.length && 'text-warning']}>
				{chosenSets.length
					? 'Questions come from the exercises of the chosen sets.'
					: 'Choose at least one set.'}
			</Form.Description>
		</Form.Fieldset>
	{/if}
	{#if kind !== 'summary' && !fixedQuestions}
		<Form.Field form={editor} name="coverage">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>Coverage</Form.Label>
					<NativeSelect.Root {...props} class="w-full" bind:value={$form.coverage} disabled={busy}>
						{#each Object.entries(COVERAGES) as [value, coverage] (value)}
							<NativeSelect.Option {value}>{coverage.label} · {coverage.hint}</NativeSelect.Option>
						{/each}
					</NativeSelect.Root>
				{/snippet}
			</Form.Control>
			<Form.Description>The size follows from how much your sources contain.</Form.Description>
			<Form.FieldErrors />
		</Form.Field>
	{/if}
	{#if (kind === 'quiz' || kind === 'lesson') && !fixedQuestions}
		<Form.Fieldset form={editor} name="questionStyles" class="space-y-2">
			<Form.Legend>Question types</Form.Legend>
			{#each Object.entries(QUESTION_STYLES) as [value, label] (value)}
				{const style = $derived(value as QuestionStyle)}
				<Form.Control>
					{#snippet children({ props })}
						<div class="flex items-center gap-2">
							<Checkbox
								{...props}
								value={style}
								disabled={busy}
								checked={$form.questionStyles.includes(style)}
								onCheckedChange={(checked) =>
									($form.questionStyles = checked
										? [...$form.questionStyles, style]
										: $form.questionStyles.filter((item) => item !== style))}
							/>
							<Form.Label class="font-normal">{label}</Form.Label>
						</div>
					{/snippet}
				</Form.Control>
			{/each}
			<Form.FieldErrors />
		</Form.Fieldset>
	{/if}
	{#if kind === 'lesson'}
		<Form.Field form={editor} name="voiceMode">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>Voice</Form.Label>
					<NativeSelect.Root
						{...props}
						class="w-full"
						bind:value={$form.voiceMode}
						disabled={busy}
						onchange={() => {
							if ($form.voiceMode !== 'off' && !catalog) void loadCatalog();
						}}
					>
						{#each Object.entries(VOICE_MODES) as [value, mode] (value)}
							<NativeSelect.Option {value}>{mode.label} · {mode.hint}</NativeSelect.Option>
						{/each}
					</NativeSelect.Root>
				{/snippet}
			</Form.Control>
			<Form.Description>
				You can add, change or remove the voice later in the lesson.
			</Form.Description>
			<Form.FieldErrors />
		</Form.Field>
	{/if}
	{#if kind === 'quiz' || kind === 'lesson'}
		<Form.Field form={editor} name="sourceFigures">
			<Form.Control>
				{#snippet children({ props })}
					<div class="flex items-center justify-between gap-3">
						<Form.Label>Use figures from your sources</Form.Label>
						<Switch {...props} bind:checked={$form.sourceFigures} disabled={busy} />
					</div>
				{/snippet}
			</Form.Control>
			<Form.Description>
				{!$form.sourceFigures
					? 'Figures from your sources are left out.'
					: kind === 'lesson'
						? 'Slides and questions can show figures from your sources.'
						: 'Questions can show figures from your sources.'}
			</Form.Description>
			<Form.FieldErrors />
		</Form.Field>
	{/if}
	{#if kind === 'lesson'}
		<Form.Field form={editor} name="illustrations">
			<Form.Control>
				{#snippet children({ props })}
					<div class="flex items-center justify-between gap-3">
						<Form.Label>Generate illustrations</Form.Label>
						<Switch
							{...props}
							bind:checked={$form.illustrations}
							disabled={busy || !canIllustrate}
						/>
					</div>
				{/snippet}
			</Form.Control>
			<Form.Description>
				{canIllustrate
					? $form.sourceFigures
						? 'Each slide shows what explains it best: a clear figure from your sources, a generated picture, a diagram or text.'
						: 'A picture is generated wherever one explains a slide best.'
					: $form.sourceFigures
						? 'Slides use the figures of your sources. Set GEMINI_API_KEY to generate more.'
						: 'Set GEMINI_API_KEY to generate pictures.'}
			</Form.Description>
			<Form.FieldErrors />
		</Form.Field>
	{/if}
	{#if spoken}
		<ErrorAlert message={catalogError} onRetry={loadCatalog} />
		<div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
			{#if kind === 'audio'}
				<Form.Field form={editor} name="audioStyle" class="sm:col-span-2">
					<Form.Control>
						{#snippet children({ props })}
							<Form.Label>Style</Form.Label>
							<NativeSelect.Root
								{...props}
								class="w-full"
								bind:value={$form.audioStyle}
								disabled={busy}
							>
								{#each Object.entries(AUDIO_STYLES) as [value, style] (value)}
									<NativeSelect.Option {value}>{style.label}</NativeSelect.Option>
								{/each}
							</NativeSelect.Root>
						{/snippet}
					</Form.Control>
					<Form.FieldErrors />
				</Form.Field>
			{/if}
			{#snippet voiceOptions(voices: Voice[])}
				{#each voices as voice (voice.voiceId)}
					<NativeSelect.Option value={voice.voiceId}>
						{voice.description ? `${voice.name} · ${voice.description}` : voice.name}
					</NativeSelect.Option>
				{:else}
					<NativeSelect.Option value="">
						{catalog ? 'No voices available' : 'Loading voices…'}
					</NativeSelect.Option>
				{/each}
			{/snippet}
			<Form.Field form={editor} name="voiceId" class={[!dialogue && 'sm:col-span-2']}>
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>
							{kind === 'session' || kind === 'lesson'
								? 'Voice'
								: dialogue
									? 'Tutor voice'
									: 'Narrator voice'}
						</Form.Label>
						<NativeSelect.Root
							{...props}
							class="w-full"
							bind:value={() => voiceId, (next) => ($form.voiceId = next)}
							disabled={busy || !catalog}
						>
							{@render voiceOptions(catalog?.voices ?? [])}
						</NativeSelect.Root>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
			{#if dialogue}
				<Form.Field form={editor} name="learnerVoiceId">
					<Form.Control>
						{#snippet children({ props })}
							<Form.Label>Learner voice</Form.Label>
							<NativeSelect.Root
								{...props}
								class="w-full"
								bind:value={() => learnerVoiceId, (next) => ($form.learnerVoiceId = next)}
								disabled={busy || !catalog}
							>
								{@render voiceOptions(learnerVoices)}
							</NativeSelect.Root>
						{/snippet}
					</Form.Control>
					<Form.FieldErrors />
				</Form.Field>
			{/if}
			<Form.Field form={editor} name="speechModelId">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Speech model</Form.Label>
						<NativeSelect.Root
							{...props}
							class="w-full"
							bind:value={() => speechModelId, (next) => ($form.speechModelId = next)}
							disabled={busy || !catalog}
						>
							{#each catalog?.models ?? [] as model (model.modelId)}
								<NativeSelect.Option value={model.modelId}>
									{model.name} · {model.costMultiplier}× credits
								</NativeSelect.Option>
							{:else}
								<NativeSelect.Option value="">
									{catalog ? 'No speech models available' : 'Loading models…'}
								</NativeSelect.Option>
							{/each}
						</NativeSelect.Root>
					{/snippet}
				</Form.Control>
				{#if kind === 'session'}
					<Form.Description>Flash models answer fastest.</Form.Description>
				{/if}
				<Form.FieldErrors />
			</Form.Field>
		</div>
	{/if}
	{#if !models.length}
		<p class="text-xs text-muted-foreground">Set up Claude in Settings to continue.</p>
	{/if}
	{#if error}<p role="alert" class="text-sm text-destructive">{error}</p>{/if}
	<Dialog.Footer>
		<Button type="submit" disabled={busy || !ready || !materialIds.length || !models.length}>
			<Sparkles />{busy ? 'Starting…' : `Create ${copy.one}`}
		</Button>
	</Dialog.Footer>
</form>
