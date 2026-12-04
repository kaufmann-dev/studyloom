import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import {
	lessonSchema,
	lessonSections,
	planSegments,
	planSittings,
	quizQuestions,
	quizSchema,
	studyPlanSchema
} from '../domain';
import { closeDatabase, db } from './db';
import { outputs, projects } from './db/schema';
import { useTestDatabase } from './testing';

const citation = { materialId: '00000000-0000-4000-8000-000000000001', locator: 'page:1' };
const question = (id: string) => ({
	id,
	body: 'Which side does water move to? {{answer}}',
	fields: [
		{
			id: 'answer',
			type: 'select',
			display: 'radio',
			points: 1,
			options: [
				{ id: 'a', text: 'The saltier side' },
				{ id: 'b', text: 'The fresher side' }
			],
			correct: 'a'
		}
	],
	explanation: 'Water follows salt.',
	feedback: { correct: 'Right.', incorrect: 'Water follows salt.' },
	citations: [citation]
});
const section = (id: string, title: string) => ({
	id,
	title,
	beats: [{ id: `${id}b1`, narration: title, slide: { kind: 'content', markdown: '- Point' } }],
	questions: [question(`${id}q1`)],
	citations: [citation]
});
const segment = (title: string) => ({
	title,
	explanation: 'Water moves towards more salt.',
	question: 'Why does a cucumber shrink in salt water?',
	keyPoints: ['Water leaves it'],
	modelAnswer: 'Water moves out towards the saltier side.',
	misconceptions: [],
	citations: [citation]
});
/** The shapes stored before study tools were divided into chapters and parts. */
const oldLesson = {
	lesson: {
		title: 'Osmosis',
		images: [],
		chapters: [
			{
				id: 'c01',
				title: 'Water',
				sections: [section('c01s01', 'Salt'), section('c01s02', 'Cells')]
			},
			{ id: 'c02', title: 'Plants', sections: [section('c02s01', 'Roots')] }
		]
	},
	voice: null
};
const oldQuiz = {
	title: 'Osmosis',
	images: [],
	parts: [
		{ id: 'p01', title: 'Water', questions: [question('p01q01'), question('p01q02')] },
		{ id: 'p02', title: 'Plants', questions: [question('p02q01')] }
	]
};
const oldStudy = {
	plan: {
		title: 'Osmosis',
		intro: 'Two parts follow.',
		segments: [segment('Salt'), segment('Cells')]
	},
	voiceId: 'voice',
	voiceName: 'Voice',
	speechModelId: 'model',
	speechModelName: 'Model',
	characters: 100
};

describe.skipIf(!process.env.TEST_DATABASE_URL)('Sittings migration', () => {
	it('divides stored lessons, quizzes and sessions into chapters and parts, and can run twice', async () => {
		const environment = await useTestDatabase('sittings');
		// Stored lessons match today's schema only once their questions also name the beat they follow.
		const files = ['drizzle/0024_sittings.sql', 'drizzle/0027_question_placement.sql'];
		const statements = (await Promise.all(files.map((file) => readFile(file, 'utf8')))).flatMap(
			(text) => text.split('--> statement-breakpoint')
		);
		const migrate = async () => {
			for (const statement of statements) await db().execute(sql.raw(statement));
		};
		const [project] = await db().insert(projects).values({ name: 'Biology' }).returning();
		try {
			const output = {
				projectId: project.id,
				content: '',
				materialIds: [],
				sourceSnapshot: [],
				modelId: 'default'
			};
			const [lesson, quiz, study] = await db()
				.insert(outputs)
				.values([
					{ ...output, kind: 'lesson', title: 'Lesson', lesson: oldLesson as never },
					{ ...output, kind: 'quiz', title: 'Quiz', quiz: oldQuiz as never },
					{ ...output, kind: 'session', title: 'Session', study: oldStudy as never }
				])
				.returning();

			await migrate();
			// Converted rows no longer match, so a second run changes nothing.
			await migrate();

			const stored = async (id: string) =>
				(await db().select().from(outputs).where(eq(outputs.id, id)))[0];
			// A lesson chapter keeps its id and its sections in one part.
			const lessonRow = await stored(lesson.id);
			const migratedLesson = lessonSchema.parse(lessonRow.lesson?.lesson);
			expect(
				migratedLesson.chapters.map((chapter) => [
					chapter.id,
					chapter.parts.map((part) => [part.id, part.title])
				])
			).toEqual([
				['c01', [['c01p01', 'Water']]],
				['c02', [['c02p01', 'Plants']]]
			]);
			expect(lessonSections(migratedLesson).map((item) => item.id)).toEqual([
				'c01s01',
				'c01s02',
				'c02s01'
			]);
			expect(lessonRow.lesson?.voice).toBeNull();
			// Each quiz part becomes a chapter of its own; every question keeps its id.
			const migratedQuiz = quizSchema.parse((await stored(quiz.id)).quiz);
			expect(
				migratedQuiz.chapters.map((chapter) => [
					chapter.id,
					chapter.title,
					chapter.parts.map((part) => part.id)
				])
			).toEqual([
				['c01', 'Water', ['p01']],
				['c02', 'Plants', ['p02']]
			]);
			expect(quizQuestions(migratedQuiz).map((item) => item.id)).toEqual([
				'p01q01',
				'p01q02',
				'p02q01'
			]);
			// A session becomes one sitting of all its segments, in their order.
			const studyRow = await stored(study.id);
			const plan = studyPlanSchema.parse(studyRow.study?.plan);
			expect(planSegments(plan).map((item) => item.title)).toEqual(['Salt', 'Cells']);
			expect(planSittings(plan)).toEqual([
				{
					chapter: 0,
					part: 0,
					chapterTitle: 'Osmosis',
					title: 'Osmosis',
					divided: false,
					first: 0,
					end: 2
				}
			]);
			expect(plan.intro).toBe('Two parts follow.');
			expect(studyRow.study?.voiceId).toBe('voice');
		} finally {
			await db().delete(projects).where(eq(projects.id, project.id));
			await closeDatabase();
			await environment.restore();
		}
	});
});
