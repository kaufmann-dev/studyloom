import { beforeEach, describe, expect, it, vi } from 'vitest';
import { chapterSections, lessonQuestions, lessonSchema, type Answer } from '#lib/domain.js';
import { LessonSession } from './lesson.svelte.js';

const citation = { materialId: '00000000-0000-4000-8000-000000000001', locator: 'page:1' };
const question = (id: string) => ({
	id,
	body: 'Value: {{value}}',
	fields: [{ id: 'value', type: 'number', correct: 25, why: 'It is 25, because…' }],
	explanation: '',
	citations: [citation]
});
const section = (id: string, beats: number, questions: string[]) => ({
	id,
	title: id,
	beats: Array.from({ length: beats }, (_, i) => ({
		id: `${id}b${i + 1}`,
		narration: 'Listen.',
		slide: { kind: 'content', markdown: 'Point' }
	})),
	// Asked after the last beat unless a test places them.
	questions: questions.map((id) => ({ ...question(id), after: beats })),
	citations: [citation]
});
type Section = ReturnType<typeof section>;
/** A chapter that is not divided: one part, titled like the chapter. */
const chapter = (id: string, title: string, sections: Section[]) => ({
	id,
	title,
	parts: [{ id: `${id}p01`, title, sections }]
});
const lesson = lessonSchema.parse({
	title: 'Key figures',
	chapters: [
		chapter('c01', 'One', [section('c01s01', 2, ['q1']), section('c01s02', 1, [])]),
		chapter('c02', 'Two', [section('c02s01', 1, ['q2'])])
	]
});
/** A lesson whose second chapter is divided into two parts. */
const divided = lessonSchema.parse({
	title: 'Costs',
	chapters: [
		chapter('c01', 'Basics', [section('c01s01', 1, ['q1'])]),
		{
			id: 'c02',
			title: 'Cost accounting',
			parts: [
				{
					id: 'c02p01',
					title: 'Cost types',
					sections: [section('c02s01', 1, ['q2']), section('c02s02', 1, [])]
				},
				{ id: 'c02p02', title: 'Cost centres', sections: [section('c02s03', 1, ['q3'])] }
			]
		}
	]
});
const answered = (questionId: string, state: 'correct' | 'incorrect', feedback = ''): Answer => {
	const score = state === 'correct' ? 1 : 0;
	return {
		id: `answer-of-${questionId}`,
		attemptId: null,
		questionId,
		values: { value: state === 'correct' ? '25' : '24' },
		result: {
			questionId,
			score,
			state,
			fields: [{ fieldId: 'value', state, score, expected: '25' }]
		},
		status: 'graded',
		feedback,
		createdAt: ''
	};
};

const voice = {
	voiceId: 'voice1',
	voiceName: 'Rachel',
	speechModelId: 'flash',
	speechModelName: 'Flash',
	mode: 'onDemand'
} as const;

describe('Lesson session', () => {
	beforeEach(() => localStorage.clear());

	it('stops voicing by itself once ElevenLabs credits are used up, until Play asks again', async () => {
		const limit = { provider: 'ElevenLabs', resetsAt: null };
		const fetchMock = vi
			.spyOn(globalThis, 'fetch')
			.mockImplementation(async () =>
				Response.json({ message: 'ElevenLabs credits are used up.', limit }, { status: 429 })
			);
		try {
			const session = new LessonSession('lesson-7', lesson, [], voice);
			await session.play();
			expect(session.voiceLimit).toEqual(limit);
			expect(session.audioError).toBe('');
			expect(fetchMock).toHaveBeenCalledOnce();
			// Moving on neither voices the next beat nor hides the notice.
			session.next();
			await Promise.resolve();
			expect(fetchMock).toHaveBeenCalledOnce();
			expect(session.voiceLimit).toEqual(limit);
			// Play is the learner's own try.
			await session.play();
			expect(fetchMock).toHaveBeenCalledTimes(2);
			session.setVoice(null);
			expect(session.voiceLimit).toBeNull();
		} finally {
			fetchMock.mockRestore();
		}
	});

	it('says nothing when a start is cut short by asking for the clip again', async () => {
		const fetchMock = vi
			.spyOn(globalThis, 'fetch')
			.mockImplementation(async () => Response.json({ sentences: [] }));
		let interrupt: (cause: unknown) => void = () => {};
		const play = vi
			.spyOn(HTMLMediaElement.prototype, 'play')
			.mockImplementationOnce(() => new Promise((_, reject) => (interrupt = reject)))
			.mockResolvedValue(undefined);
		const session = new LessonSession('lesson-8', lesson, [], voice);
		try {
			const first = session.play();
			await vi.waitFor(() => expect(play).toHaveBeenCalledOnce());
			// Replay loads the clip anew, which cuts the first start short.
			const second = session.play();
			interrupt(
				new DOMException('The play() request was interrupted by a new load request.', 'AbortError')
			);
			await Promise.all([first, second]);
			expect(play).toHaveBeenCalledTimes(2);
			expect(session.audioError).toBe('');
			expect(session.preparing).toBe(false);
		} finally {
			session.destroy();
			play.mockRestore();
			fetchMock.mockRestore();
		}
	});

	it('follows the spoken sentence of an explanation and plays from a clicked one', async () => {
		const sentences = [
			{ text: 'Listen.', startMs: 0 },
			{ text: 'Then look.', startMs: 1200 }
		];
		const fetchMock = vi
			.spyOn(globalThis, 'fetch')
			.mockImplementation(async () => Response.json({ sentences }));
		const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
		/** Moves the player's clock and tells it so; the element is the one `play` was called on. */
		const at = (seconds: number, event: string) => {
			const element = play.mock.contexts[0] as HTMLMediaElement;
			Object.defineProperty(element, 'currentTime', {
				value: seconds,
				configurable: true,
				writable: true
			});
			element.dispatchEvent(new Event(event));
		};
		const session = new LessonSession('lesson-9', lesson, [], voice);
		try {
			await session.play();
			expect(session.sentences).toEqual(sentences);
			// Nothing is highlighted before the clip starts.
			expect(session.spoken).toBe(-1);
			at(1.5, 'play');
			expect(session.spoken).toBe(1);
			at(0.4, 'seeked');
			expect(session.spoken).toBe(0);
			// A pause keeps the place.
			at(0.4, 'pause');
			expect(session.spoken).toBe(0);
			// Clicking a sentence plays from its start.
			session.playFrom(1);
			expect((play.mock.contexts[0] as HTMLMediaElement).currentTime).toBe(1.2);
			expect(session.spoken).toBe(1);
			expect(play).toHaveBeenCalledTimes(2);
			session.stop();
			expect(session.sentences).toEqual([]);
			expect(session.spoken).toBe(-1);
		} finally {
			session.destroy();
			play.mockRestore();
			fetchMock.mockRestore();
		}
	});

	it('walks every beat and question in order and jumps to sections', () => {
		const session = new LessonSession('lesson-1', lesson, []);
		expect(session.steps.map((step) => step.kind)).toEqual([
			'beat',
			'beat',
			'question',
			'beat',
			'beat',
			'question'
		]);
		expect(session.position).toBe(0);
		session.next();
		session.next();
		expect(session.question?.id).toBe('q1');
		session.goTo(1, 0);
		expect(session.section.id).toBe('c02s01');
		expect(session.sectionSteps.map((item) => item.position)).toEqual([4, 5]);
		session.next();
		session.next();
		expect(session.finished).toBe(true);
		session.next();
		expect(session.position).toBe(session.steps.length);
		session.previous();
		expect(session.question?.id).toBe('q2');
	});
	it('asks each question right after the beat it follows', () => {
		const placed = section('c01s01', 3, ['q1', 'q2', 'q3']);
		placed.questions = placed.questions.map((item, i) => ({ ...item, after: [1, 3, 3][i] }));
		const interleaved = lessonSchema.parse({
			title: 'Key figures',
			chapters: [chapter('c01', 'One', [placed])]
		});
		const session = new LessonSession('lesson-placed', interleaved, []);
		expect(session.steps.map(({ kind, index }) => `${kind} ${index + 1}`)).toEqual([
			'beat 1',
			'question 1',
			'beat 2',
			'beat 3',
			'question 2',
			'question 3'
		]);
		session.next();
		expect(session.question?.id).toBe('q1');
		session.next();
		expect(session.step).toMatchObject({ kind: 'beat', index: 1 });
	});
	it('starts at the first open question, then where the learner left', () => {
		const first = new LessonSession('lesson-2', lesson, [answered('q1', 'correct')]);
		// q1 is answered, so the lesson opens on the section of q2.
		expect(first.section.id).toBe('c02s01');
		first.goTo(0, 1);
		const again = new LessonSession('lesson-2', lesson, [answered('q1', 'correct')]);
		expect(again.section.id).toBe('c01s02');
	});
	it('knows what is done and scores and retries answers', () => {
		const session = new LessonSession('lesson-3', lesson, [answered('q1', 'incorrect')]);
		const [one, two] = chapterSections(lesson.chapters[0]);
		expect(session.isDone(one)).toBe(true);
		// A section without questions is done once it was opened.
		expect(session.isDone(two)).toBe(false);
		session.goTo(0, 1);
		expect(session.isDone(two)).toBe(true);
		session.goToStep(2);
		expect(session.score(chapterSections(lesson.chapters[0]))).toEqual({ questions: 1, score: 0 });
		session.retry(one.questions[0]);
		expect(session.answerOf('q1')).toBeUndefined();
		expect(session.valuesOf('q1')).toEqual({});
	});
	it('sends what was typed into the question', async () => {
		const fetchMock = vi
			.spyOn(globalThis, 'fetch')
			.mockImplementation(async () => Response.json({ answer: answered('q1', 'incorrect') }));
		const session = new LessonSession('lesson-9', lesson, [], null);
		try {
			session.setDraft('q1', { value: '24' });
			await session.submit(lessonQuestions(lesson)[0]);
			expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({
				questionId: 'q1',
				values: { value: '24' }
			});
			expect(session.answerOf('q1')?.result.state).toBe('incorrect');
		} finally {
			session.destroy();
			fetchMock.mockRestore();
		}
	});

	it('shows the grade of an answer that was still being graded when the lesson was opened', async () => {
		const fetchMock = vi
			.spyOn(globalThis, 'fetch')
			.mockImplementation(async () =>
				Response.json({ answers: [answered('q1', 'correct', 'Well argued.')] })
			);
		const grading = { ...answered('q1', 'incorrect'), status: 'grading' as const };
		const session = new LessonSession('lesson-10', lesson, [grading], null);
		try {
			await vi.waitFor(() => expect(session.answerOf('q1')?.status).toBe('graded'));
			expect(session.answerOf('q1')?.feedback).toBe('Well argued.');
		} finally {
			session.destroy();
			fetchMock.mockRestore();
		}
	});
	it('says nothing about a closed answer without mistakes, but comments on written ones', () => {
		const right = new LessonSession('lesson-5', lesson, [answered('q1', 'correct')]);
		right.goToStep(2);
		expect(right.step.kind).toBe('question');
		expect(right.clipKey).toBe('');
		// Claude's feedback on a written answer is said even when it earned every point.
		const written = new LessonSession('lesson-6', lesson, [
			answered('q1', 'correct', 'Well argued.')
		]);
		written.goToStep(2);
		expect(written.clipKey).toBe('answer-answer-of-q1');
	});
	it('walks across the parts of a divided chapter, numbering sections within the chapter', () => {
		const session = new LessonSession('lesson-4', divided, []);
		expect(
			session.steps.map(
				({ chapter, part, section, kind }) => `${chapter}.${part}.${section}:${kind}`
			)
		).toEqual([
			'0.0.0:beat',
			'0.0.0:question',
			'1.0.0:beat',
			'1.0.0:question',
			'1.0.1:beat',
			'1.1.2:beat',
			'1.1.2:question'
		]);
		expect(session.partCount).toBe(1);
		expect(session.part.title).toBe('Basics');
		session.goTo(1, 1);
		expect(session.section.id).toBe('c02s02');
		expect(session.part.id).toBe('c02p01');
		expect(session.partCount).toBe(2);
		// The next screen is the first of the chapter's second part.
		session.next();
		expect(session.step).toMatchObject({ chapter: 1, part: 1, section: 2, kind: 'beat' });
		expect(session.section.id).toBe('c02s03');
		expect(session.part.title).toBe('Cost centres');
		session.next();
		expect(session.question?.id).toBe('q3');
		expect(session.sectionSteps.map((item) => item.position)).toEqual([5, 6]);
		session.previous();
		session.previous();
		expect(session.part.id).toBe('c02p01');
		// A saved place counts sections within the chapter, so it opens the same section again.
		session.goTo(1, 2);
		const again = new LessonSession('lesson-4', divided, []);
		expect(again.section.id).toBe('c02s03');
		expect(again.score(chapterSections(divided.chapters[1]))).toEqual({ questions: 2, score: 0 });
	});
});
