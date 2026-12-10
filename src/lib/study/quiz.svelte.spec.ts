import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { quizSchema, type Answer, type QuizAttempt } from '#lib/domain.js';
import { QuizSession } from './quiz.svelte.js';

const citation = { materialId: '00000000-0000-4000-8000-000000000001', locator: 'page:1' };
const question = (id: string) => ({
	id,
	body: 'Value: {{value}}',
	fields: [{ id: 'value', type: 'number', correct: 25, why: 'It is 25, because…' }],
	explanation: '',
	citations: [citation]
});
const essay = (id: string) => ({
	id,
	body: 'Explain: {{text}}',
	fields: [{ id: 'text', type: 'essay', modelAnswer: 'Because.', rubric: 'Names the cause.' }],
	explanation: '',
	citations: [citation]
});
const quiz = quizSchema.parse({
	title: 'Costs',
	chapters: [
		{
			id: 'c01',
			title: 'Basics',
			parts: [{ id: 'c01p01', title: 'Basics', questions: [question('q1'), question('q2')] }]
		},
		{
			id: 'c02',
			title: 'Writing',
			parts: [{ id: 'c02p01', title: 'Writing', questions: [essay('q3')] }]
		}
	]
});
const outputId = '33333333-3333-4333-8333-333333333333';
const answer = (
	attemptId: string,
	questionId: string,
	score: number,
	status: Answer['status'] = 'graded'
): Answer => ({
	id: `answer-${attemptId}-${questionId}`,
	attemptId,
	questionId,
	values: { value: score ? '25' : '' },
	result: {
		questionId,
		score,
		state: status === 'graded' ? (score ? 'correct' : 'incorrect') : 'pending',
		fields: []
	},
	status,
	feedback: '',
	createdAt: '2026-12-05T08:00:00Z'
});
const attempt = (id: string, partId: string, answers: Answer[]): QuizAttempt => ({
	id,
	outputId,
	partId,
	practiceId: null,
	questionIds: [],
	answers,
	createdAt: '2026-12-05T08:00:00Z'
});
const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('QuizSession', () => {
	beforeEach(() => localStorage.clear());
	afterEach(() => vi.restoreAllMocks());

	it('scores a part from its newest finished attempt and opens it where it stands', () => {
		const server = [
			attempt('a3', 'c01p01', [answer('a3', 'q1', 1)]),
			attempt('a2', 'c01p01', [answer('a2', 'q1', 1), answer('a2', 'q2', 0)])
		];
		const session = new QuizSession(outputId, quiz, () => server, vi.fn());
		const [basics, writing] = session.sheets;
		// Every question of the quiz counts the same: one right of three.
		expect(session.standing).toEqual({ score: 1 / 3, finished: 1 });
		// The newest attempt is still open: it goes on at its first unchecked question.
		expect(session.shownIn(basics)).toMatchObject({ ordinal: 2, current: true });
		expect(session.stepOf(session.partSitting(basics))).toBe('q2');
		expect(session.stepOf(session.partSitting(writing))).toBe('q3');
		// An older attempt is reviewed from its results.
		session.viewAttempt(basics, 'a2');
		expect(session.shownIn(basics)).toMatchObject({ ordinal: 1, current: false });
		expect(session.stepOf(session.partSitting(basics))).toBe('results');
	});

	it('starts an attempt with the first check and moves on to what is still open', async () => {
		let server: QuizAttempt[] = [];
		const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
			if (String(input).endsWith('/attempts'))
				return json({ attempt: attempt('a1', 'c01p01', []) }, 201);
			return json({ answer: answer('a1', 'q2', 1) }, 202);
		});
		const refresh = vi.fn(() => {
			server = [attempt('a1', 'c01p01', [answer('a1', 'q2', 1)])];
		});
		const session = new QuizSession(outputId, quiz, () => server, refresh);
		const [basics] = session.sheets;
		const q2 = basics.part.questions[1];
		session.setDraft(q2, { value: '25' });
		expect(localStorage.getItem(`studyloom:quiz-draft:${outputId}`)).toContain('q2');
		expect(await session.check(q2)).toBe(true);
		expect(fetchMock.mock.calls.map(([path]) => path)).toEqual([
			`/api/outputs/${outputId}/attempts`,
			`/api/outputs/${outputId}/answers`
		]);
		expect(refresh).toHaveBeenCalledOnce();
		expect(session.markOf(session.answerIn(session.shown?.attempt, 'q2'))).toBe('correct');
		expect(session.drafts).toEqual({});
		expect(session.nextStep('q2')).toBe('q1');
		expect(session.checkedCount(basics.part.questions, session.shown?.attempt)).toBe(1);
	});

	it('finishes the part once its last open question is checked', async () => {
		const server = [attempt('a1', 'c01p01', [answer('a1', 'q1', 1)])];
		const fetchMock = vi
			.spyOn(globalThis, 'fetch')
			.mockImplementation(async () => json({ answer: answer('a1', 'q2', 0) }, 202));
		const session = new QuizSession(outputId, quiz, () => server, vi.fn());
		const [basics] = session.sheets;
		const q2 = basics.part.questions[1];
		session.setDraft(q2, { value: '20' });
		expect(await session.check(q2)).toBe(true);
		expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({
			attemptId: 'a1',
			questionId: 'q2',
			values: { value: '20' }
		});
		expect(session.finished(basics.part.questions, session.shown?.attempt)).toBe(true);
		expect(session.nextStep('q2')).toBe('results');
		expect(session.scoreOf(basics.part.questions, session.shown?.attempt)).toBe(0.5);
	});

	it('goes on while a written answer is graded and offers it again when grading fails', async () => {
		let server = [attempt('a1', 'c02p01', [])];
		vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
			if (String(input).startsWith('/api/jobs/'))
				return json({ job: { id: 'job-1', status: 'failed', error: 'Grading failed.' } });
			return json({ answer: answer('a1', 'q3', 0, 'grading'), jobId: 'job-1' }, 202);
		});
		const refresh = vi.fn(() => {
			server = [attempt('a1', 'c02p01', [answer('a1', 'q3', 0, 'failed')])];
		});
		const session = new QuizSession(outputId, quiz, () => server, refresh);
		session.openPart(1);
		const q3 = session.sheets[1].part.questions[0];
		session.setDraft(q3, { text: 'Because of costs.' });
		expect(await session.check(q3)).toBe(true);
		await vi.waitFor(() => expect(session.errors.q3?.message).toBe('Grading failed.'));
		expect(session.markOf(session.answerIn(session.shown?.attempt, 'q3'))).toBe('failed');
		expect(session.checked(session.shown?.attempt, q3)).toBe(false);
		session.destroy();
	});

	it('starts a part again in a new attempt and forgets its drafts', async () => {
		let server = [attempt('a1', 'c01p01', [answer('a1', 'q1', 1), answer('a1', 'q2', 1)])];
		vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
			json({ attempt: attempt('a2', 'c01p01', []) }, 201)
		);
		const session = new QuizSession(outputId, quiz, () => server, vi.fn());
		const [basics] = session.sheets;
		session.show('results');
		await session.tryAgain(basics);
		expect(session.shownIn(basics)).toMatchObject({ ordinal: 2, current: true });
		expect(session.stepOf(session.partSitting(basics))).toBe('q1');
		// The finished attempt still counts until the new one is finished.
		server = [attempt('a1', 'c01p01', [answer('a1', 'q1', 1), answer('a1', 'q2', 1)])];
		expect(session.newestFinished(basics)?.id).toBe('a1');
	});

	it('shows the quiz an edit returns and forgets what was typed into the edited question', async () => {
		const edited = structuredClone(quiz);
		edited.chapters[0].parts[0].questions.splice(1, 1);
		const fetchMock = vi
			.spyOn(globalThis, 'fetch')
			.mockImplementation(async () => json({ quiz: edited }));
		const refresh = vi.fn();
		const session = new QuizSession(outputId, quiz, () => [], refresh);
		const [basics] = session.sheets;
		session.setDraft(basics.part.questions[1], { value: '20' });
		expect(basics.part.questions).toHaveLength(2);
		await session.deleteQuestion('q2');
		expect(fetchMock.mock.calls[0]).toEqual([
			`/api/outputs/${outputId}/questions/q2`,
			expect.objectContaining({ method: 'DELETE' })
		]);
		expect(session.questions.map((question) => question.id)).toEqual(['q1', 'q3']);
		expect(session.sheets[0].part.questions).toHaveLength(1);
		expect(session.drafts).toEqual({});
		expect(refresh).toHaveBeenCalledOnce();
	});
});
