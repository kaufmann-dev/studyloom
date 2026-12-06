import { describe, expect, it, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';
import type { Quiz, QuizAttempt } from '#lib/domain.js';
import { db, closeDatabase } from './db';
import { answers, attempts, jobs, outputs, projects } from './db/schema';
import { callApi, useTestDatabase } from './testing';

vi.mock('./claude', async (importOriginal) => ({
	...(await importOriginal<typeof import('./claude')>()),
	offeredModel: vi.fn(async (modelId: string) => modelId)
}));

const citation = { materialId: '6f1c2d3e-4a5b-4c6d-8e7f-0a1b2c3d4e5f', locator: 'page:1' };
/** A question asking for one number. */
const numberQuestion = (body: string, correct: number) => ({
	body: `${body} {{n}}`,
	fields: [{ id: 'n', type: 'number' as const, points: 1, correct, tolerance: 0, why: '' }],
	explanation: `It is ${correct}.`
});
const quiz = {
	title: 'Costs',
	chapters: [
		{
			id: 'c01',
			title: 'Costs',
			parts: [
				{
					id: 'c01p01',
					title: 'Fixed costs',
					questions: [
						{ id: 'c01p01q01', ...numberQuestion('Rent?', 10), citations: [citation] },
						{ id: 'c01p01q02', ...numberQuestion('Wages?', 20), citations: [citation] }
					]
				},
				{
					id: 'c01p02',
					title: 'Variable costs',
					questions: [
						{ id: 'c01p02q01', ...numberQuestion('Material?', 30), citations: [citation] }
					]
				}
			]
		}
	],
	images: []
};
const questionsOf = (edited: Quiz, partId: string) =>
	edited.chapters[0].parts.find((part) => part.id === partId)!.questions;

describe.skipIf(!process.env.TEST_DATABASE_URL)('Editing quiz questions by hand', () => {
	it('regrades or discards answers, keeps a part’s last question and lets practice go on', async () => {
		const test = await useTestDatabase('quiz-edit');
		const [project] = await db().insert(projects).values({ name: 'Economics' }).returning();
		try {
			const [made] = await db()
				.insert(jobs)
				.values({ projectId: project.id, kind: 'quiz', queue: 'interactive', status: 'succeeded' })
				.returning();
			await db().insert(outputs).values({
				id: made.id,
				projectId: project.id,
				kind: 'quiz',
				title: 'Costs',
				content: '',
				materialIds: [],
				sourceSnapshot: [],
				modelId: 'default',
				quiz
			});
			const base = `/api/outputs/${made.id}`;
			const answer = (attemptId: string, questionId: string, n: string) =>
				callApi(`${base}/answers`, { body: { attemptId, questionId, values: { n } } });
			const edit = async (path: string, method: string, body?: unknown) =>
				((await (await callApi(`${base}/${path}`, { method, body })).json()) as { quiz: Quiz })
					.quiz;
			const answersTo = (questionId: string) =>
				db()
					.select()
					.from(answers)
					.where(and(eq(answers.outputId, made.id), eq(answers.questionId, questionId)));

			const [attempt] = await db()
				.insert(attempts)
				.values({ outputId: made.id, partId: 'c01p01' })
				.returning();
			await answer(attempt.id, 'c01p01q01', '12');
			await answer(attempt.id, 'c01p01q02', '20');

			// A changed solution regrades the answers given.
			await edit('questions/c01p01q01', 'PUT', { question: numberQuestion('Rent?', 12) });
			expect(await answersTo('c01p01q01')).toMatchObject([
				{ status: 'graded', score: 1, result: { state: 'correct' } }
			]);
			// A changed question discards them, and keeps its sources.
			const reworded = await edit('questions/c01p01q02', 'PUT', {
				question: numberQuestion('Wages per month?', 20)
			});
			expect(await answersTo('c01p01q02')).toEqual([]);
			expect(questionsOf(reworded, 'c01p01')[1]).toMatchObject({
				id: 'c01p01q02',
				body: 'Wages per month? {{n}}',
				citations: [citation]
			});

			const added = await callApi(`${base}/questions`, {
				body: { partId: 'c01p01', question: numberQuestion('Energy?', 5) }
			});
			expect(added.status).toBe(201);
			const energy = questionsOf(((await added.json()) as { quiz: Quiz }).quiz, 'c01p01')[2];
			expect(energy).toMatchObject({ body: 'Energy? {{n}}', citations: [] });
			expect(energy.id).toMatch(/^c01p01x[0-9a-f]{8}$/);
			const [stored] = await db().select().from(outputs).where(eq(outputs.id, made.id));
			expect(stored.citations).toHaveLength(3);

			await expect(
				callApi(`${base}/questions/c01p02q01`, { method: 'DELETE' })
			).rejects.toMatchObject({ status: 409 });
			await expect(
				callApi(`${base}/questions/c01p01q09`, {
					method: 'PUT',
					body: { question: numberQuestion('Gone?', 1) }
				})
			).rejects.toMatchObject({ status: 404 });

			// Practice: a round with a question deleted while it ran can still be finished.
			const started = await callApi(`${base}/attempts`, { body: { practice: 'start' } });
			const round = ((await started.json()) as { attempt: QuizAttempt }).attempt;
			await answer(round.id, 'c01p01q01', '12');
			await answer(round.id, energy.id, '5');
			await answer(round.id, 'c01p02q01', '30');
			const next = () => callApi(`${base}/attempts`, { body: { practice: 'next' } });
			await expect(next()).rejects.toMatchObject({ status: 409 });
			await edit('questions/c01p01q02', 'DELETE');
			expect(await answersTo('c01p01q02')).toEqual([]);
			await expect(next()).rejects.toMatchObject({ status: 409 });
			// A question added later is asked in the next round.
			const later = questionsOf(
				await edit('questions', 'POST', {
					partId: 'c01p02',
					question: numberQuestion('Packaging?', 2)
				}),
				'c01p02'
			)[1];
			const nextRound = ((await (await next()).json()) as { attempt: QuizAttempt }).attempt;
			expect(nextRound.questionIds).toEqual([later.id]);

			// Nothing is edited while answers of the quiz are being graded.
			await db().insert(jobs).values({
				projectId: project.id,
				kind: 'grade',
				queue: 'interactive',
				outputId: made.id
			});
			await expect(
				callApi(`${base}/questions/${later.id}`, { method: 'DELETE' })
			).rejects.toMatchObject({ status: 409 });
		} finally {
			await db().delete(projects).where(eq(projects.id, project.id));
			await closeDatabase();
			await test.restore();
		}
	});
});
