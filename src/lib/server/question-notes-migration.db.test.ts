import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { closeDatabase, db } from './db';
import { outputs, projects } from './db/schema';
import { useTestDatabase } from './testing';

const citation = { materialId: '00000000-0000-4000-8000-000000000001', locator: 'page:1' };
/** A question stored before every decision a learner can get wrong carried a note. */
const oldQuestion = (id: string) => ({
	id,
	body: '{{pick}} {{many}} {{cell}} {{essay}}',
	fields: [
		{
			id: 'pick',
			type: 'select',
			display: 'radio',
			points: 1,
			options: [
				{ id: 'a', text: 'Right' },
				{ id: 'b', text: 'Wrong', why: 'It is the other way round.' }
			],
			correct: 'a'
		},
		{
			id: 'many',
			type: 'multiselect',
			points: 1,
			options: [{ id: 'c', text: 'Applies' }],
			correct: ['c']
		},
		{ id: 'cell', type: 'toggle', points: 1, correct: true },
		{ id: 'essay', type: 'essay', points: 1, modelAnswer: 'Because.', rubric: '' }
	],
	explanation: '',
	feedback: { correct: 'Right.', incorrect: 'Not quite.' },
	citations: [citation]
});
/** The same question as it is stored now. */
const noted = (id: string) => ({
	id,
	body: '{{pick}} {{many}} {{cell}} {{essay}}',
	fields: [
		{
			id: 'pick',
			type: 'select',
			display: 'radio',
			points: 1,
			options: [
				{ id: 'a', text: 'Right', why: '' },
				{ id: 'b', text: 'Wrong', why: 'It is the other way round.' }
			],
			correct: 'a',
			why: ''
		},
		{
			id: 'many',
			type: 'multiselect',
			points: 1,
			options: [{ id: 'c', text: 'Applies', why: '' }],
			correct: ['c']
		},
		{ id: 'cell', type: 'toggle', points: 1, correct: true, why: '' },
		{ id: 'essay', type: 'essay', points: 1, modelAnswer: 'Because.', rubric: '' }
	],
	explanation: '',
	citations: [citation]
});
const lesson = (question: (id: string) => object) => ({
	lesson: {
		title: 'Organisation',
		images: [],
		chapters: [
			{
				id: 'c01',
				title: 'Matrix',
				parts: [
					{
						id: 'c01p01',
						title: 'Matrix',
						sections: [
							{
								id: 'c01s01',
								title: 'Two lines',
								beats: [
									{
										id: 'c01s01b1',
										narration: 'Listen.',
										slide: { kind: 'content', markdown: 'x' }
									}
								],
								questions: [{ ...question('c01s01q1'), after: 1 }],
								citations: [citation]
							},
							{
								id: 'c01s02',
								title: 'Nothing to ask',
								beats: [
									{
										id: 'c01s02b1',
										narration: 'Listen.',
										slide: { kind: 'content', markdown: 'x' }
									}
								],
								questions: [],
								citations: [citation]
							}
						]
					}
				]
			}
		]
	},
	voice: null,
	illustrations: false
});
const quiz = (question: (id: string) => object) => ({
	title: 'Organisation',
	images: [],
	chapters: [
		{
			id: 'c01',
			title: 'Matrix',
			parts: [{ id: 'c01p01', title: 'Matrix', questions: [question('q1'), question('q2')] }]
		}
	]
});

describe.skipIf(!process.env.TEST_DATABASE_URL)('Question notes migration', () => {
	it('gives stored questions empty notes and drops their spoken feedback, and can run twice', async () => {
		const environment = await useTestDatabase('question-notes');
		const statements = (await readFile('drizzle/0028_question_notes.sql', 'utf8')).split(
			'--> statement-breakpoint'
		);
		const migrate = async () => {
			for (const statement of statements) await db().execute(sql.raw(statement));
		};
		const [project] = await db().insert(projects).values({ name: 'Business' }).returning();
		const output = {
			projectId: project.id,
			content: '',
			materialIds: [],
			sourceSnapshot: [],
			modelId: 'default',
			title: 'Organisation'
		};
		try {
			await db()
				.insert(outputs)
				.values([
					{ ...output, kind: 'lesson', lesson: lesson(oldQuestion) as never },
					{ ...output, kind: 'quiz', quiz: quiz(oldQuestion) as never },
					{ ...output, kind: 'summary' }
				]);
			const read = async () =>
				(
					await db()
						.select()
						.from(outputs)
						.where(eq(outputs.projectId, project.id))
						// Rewritten rows may come back in another order.
						.orderBy(outputs.kind)
				).map((row) => [row.kind, row.lesson, row.quiz]);

			await migrate();
			const first = await read();
			expect(first).toEqual(
				expect.arrayContaining([
					['lesson', lesson(noted), null],
					['quiz', null, quiz(noted)],
					['summary', null, null]
				])
			);
			// Notes already there are kept, so a second run changes nothing.
			await migrate();
			expect(await read()).toEqual(first);
		} finally {
			await db().delete(projects).where(eq(projects.id, project.id));
			await closeDatabase();
			await environment.restore();
		}
	});
});
