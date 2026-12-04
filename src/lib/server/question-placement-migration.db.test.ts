import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { lessonSchema, lessonSections } from '../domain';
import { closeDatabase, db } from './db';
import { outputs, projects } from './db/schema';
import { useTestDatabase } from './testing';

const citation = { materialId: '00000000-0000-4000-8000-000000000001', locator: 'page:1' };
const question = (id: string) => ({
	id,
	body: 'How much is it? {{value}}',
	fields: [{ id: 'value', type: 'number', points: 1, correct: 25 }],
	explanation: '',
	feedback: { correct: 'Right.', incorrect: 'It is 25.' },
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
	questions: questions.map(question),
	citations: [citation]
});
/** A lesson stored before its questions named the beat they follow. */
const oldLesson = {
	lesson: {
		title: 'Key figures',
		images: [],
		chapters: [
			{
				id: 'c01',
				title: 'Rentability',
				parts: [
					{
						id: 'c01p01',
						title: 'Profit',
						sections: [section('c01s01', 3, ['c01s01q1', 'c01s01q2']), section('c01s02', 1, [])]
					},
					{ id: 'c01p02', title: 'Margins', sections: [section('c01s03', 2, ['c01s03q1'])] }
				]
			}
		]
	},
	voice: null
};

describe.skipIf(!process.env.TEST_DATABASE_URL)('Question placement migration', () => {
	it('asks the questions of stored lessons after their last beat, and can run twice', async () => {
		const environment = await useTestDatabase('question-placement');
		const statements = (await readFile('drizzle/0027_question_placement.sql', 'utf8')).split(
			'--> statement-breakpoint'
		);
		const migrate = async () => {
			for (const statement of statements) await db().execute(sql.raw(statement));
		};
		const [project] = await db().insert(projects).values({ name: 'Business' }).returning();
		try {
			const [lesson] = await db()
				.insert(outputs)
				.values({
					projectId: project.id,
					content: '',
					materialIds: [],
					sourceSnapshot: [],
					modelId: 'default',
					kind: 'lesson',
					title: 'Lesson',
					lesson: oldLesson as never
				})
				.returning();

			await migrate();
			const [first] = await db().select().from(outputs).where(eq(outputs.id, lesson.id));
			// Migrated rows no longer match, so a second run changes nothing.
			await migrate();
			const [second] = await db().select().from(outputs).where(eq(outputs.id, lesson.id));
			expect(second.lesson).toEqual(first.lesson);

			const migrated = lessonSchema.parse(second.lesson?.lesson);
			expect(
				lessonSections(migrated).map((item) => [
					item.id,
					item.questions.map((entry) => [entry.id, entry.after])
				])
			).toEqual([
				[
					'c01s01',
					[
						['c01s01q1', 3],
						['c01s01q2', 3]
					]
				],
				['c01s02', []],
				['c01s03', [['c01s03q1', 2]]]
			]);
			expect(second.lesson?.voice).toBeNull();
		} finally {
			await db().delete(projects).where(eq(projects.id, project.id));
			await closeDatabase();
			await environment.restore();
		}
	});
});
