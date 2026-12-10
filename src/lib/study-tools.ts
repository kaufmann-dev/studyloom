import {
	AUDIO_STYLES,
	COVERAGES,
	QUESTION_SOURCES,
	QUESTION_STYLES,
	QUESTION_STYLE_NAMES,
	SPEAKER_LABELS,
	VOICE_MODES,
	type ClaudeModel,
	type OutputSummary,
	type StudyOutput
} from './domain';

/** The words for each kind of generated study tool. */
export const STUDY_TOOLS: Record<
	StudyOutput['kind'],
	{ one: string; many: string; heading: string; title: string; intro: string }
> = {
	lesson: {
		one: 'lesson',
		many: 'lessons',
		heading: 'Lessons',
		title: 'Learn it step by step',
		intro:
			'Each chapter is explained with slides and figures from your sources, then checked with questions you answer by typing and clicking.'
	},
	summary: {
		one: 'summary',
		many: 'summaries',
		heading: 'Overviews',
		title: 'Build an overview',
		intro: 'Turn your selected materials into an overview with references to the original sources.'
	},
	quiz: {
		one: 'quiz',
		many: 'quizzes',
		heading: 'Quizzes',
		title: 'Test your understanding',
		intro:
			'Create questions from your selected sources, then get feedback on multiple-choice and written answers.'
	},
	audio: {
		one: 'audio summary',
		many: 'audio summaries',
		heading: 'Audio summaries',
		title: 'Listen to your sources',
		intro:
			'Turn your selected materials into a narrated summary or a tutor and learner conversation, with pauses to think along.'
	},
	session: {
		one: 'study session',
		many: 'study sessions',
		heading: 'Study sessions',
		title: 'Study out loud',
		intro:
			'A voice tutor explains each part, asks you a question and responds to your spoken answer. Once it starts, you only need to talk.'
	}
};

/**
 * The options a study tool was created with, in the order and words of the form. This is the one
 * place that says which options a kind shows; what an older study tool never stored is left out.
 * An option naming another study tool of the project links to it while it exists (`outputId`).
 */
export function optionList(
	output: Pick<StudyOutput, 'kind' | 'modelId' | 'audio' | 'study' | 'lesson' | 'options'>,
	models: ClaudeModel[],
	outputs: Pick<OutputSummary, 'id' | 'title'>[]
): { label: string; value: string; outputId?: string }[] {
	const { kind, audio, study, lesson } = output;
	const {
		coverage,
		questionStyles,
		questionSource,
		sourceFigures,
		exerciseSets,
		baseQuizId,
		perBaseQuestion
	} = output.options;
	const baseQuiz = outputs.find((item) => item.id === baseQuizId);
	const figures = {
		label: 'Figures from your sources',
		value: sourceFigures === undefined ? undefined : sourceFigures ? 'Used' : 'Left out'
	};
	const voice = lesson?.voice;
	const list: { label: string; value: string | undefined; outputId?: string }[] = [
		{
			label: kind === 'audio' ? 'Script model' : 'Model',
			value:
				models.find((model) => model.modelId === output.modelId)?.displayLabel ?? output.modelId
		},
		{ label: 'Questions', value: questionSource && QUESTION_SOURCES[questionSource].label },
		{
			label: 'Base quiz',
			value: baseQuizId && (baseQuiz?.title ?? 'Deleted'),
			outputId: baseQuiz?.id
		},
		{
			label: 'Per base question',
			value:
				perBaseQuestion === undefined
					? undefined
					: `${perBaseQuestion} question${perBaseQuestion === 1 ? '' : 's'}`
		},
		{ label: 'Exercise sets', value: exerciseSets?.join(', ') },
		{ label: 'Coverage', value: coverage && COVERAGES[coverage].label },
		{
			label: 'Question types',
			value:
				questionStyles &&
				(QUESTION_STYLE_NAMES.every((style) => questionStyles.includes(style))
					? 'All'
					: questionStyles.map((style) => QUESTION_STYLES[style]).join(', '))
		},
		// A lesson shows its figures beside its illustrations, as the form does.
		...(lesson ? [] : [figures])
	];
	if (audio)
		list.push(
			{ label: 'Style', value: AUDIO_STYLES[audio.style].label },
			...audio.voices.map(({ speaker, voiceName }) => ({
				label: `${SPEAKER_LABELS[speaker] ?? 'Narrator'} voice`,
				value: voiceName
			})),
			{ label: 'Speech model', value: audio.speechModelName }
		);
	if (study)
		list.push(
			{ label: 'Voice', value: study.voiceName },
			{ label: 'Speech model', value: study.speechModelName }
		);
	if (lesson)
		list.push(
			{
				label: 'Voice',
				value: voice
					? `${voice.voiceName} · ${VOICE_MODES[voice.mode].label}`
					: VOICE_MODES.off.label
			},
			{ label: 'Speech model', value: voice?.speechModelName },
			figures,
			{ label: 'Generated illustrations', value: lesson.illustrations ? 'On' : 'Off' }
		);
	return list.flatMap(({ value, ...option }) => (value ? [{ ...option, value }] : []));
}
