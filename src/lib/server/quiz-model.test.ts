import { describe, expect, it, vi } from 'vitest';
import type { Question, Quiz, Snapshot } from '../domain';
import { sectionBatches, type Ask } from './outline';
import { baseOutline, basePartData, baseTask, matchBase, quizBase } from './quiz-model';

const materialId = '00000000-0000-4000-8000-000000000001';
const figure = '11111111-1111-4111-8111-111111111111';
const quizId = '22222222-2222-4222-8222-222222222222';
const snapshot: Snapshot = [
	{
		id: materialId,
		name: 'Script',
		chunks: [
			{ locator: 'page:1', kind: 'text', text: 'Costs.' },
			{ locator: 'page:2', kind: 'text', text: 'Revenue.' }
		],
		exercises: [],
		figures: [{ id: figure, label: 'Curve', locator: 'page:1', mimeType: 'image/png' }]
	}
];
const ref = (locator: string) => ({ materialId, locator });
const question = (id: string, body = 'Mark it: {{t}}'): Question => ({
	id,
	body,
	fields: [{ id: 't', type: 'toggle', points: 1, correct: true, why: 'It belongs marked.' }],
	explanation: 'Because the sources say so.',
	citations: [ref('page:1')]
});
const quiz = (parts: { title: string; questions: Question[] }[]): Quiz => ({
	title: 'Exam',
	chapters: [
		{
			id: 'c01',
			title: 'Costs',
			parts: parts.map((part, p) => ({ id: `c01p0${p + 1}`, ...part }))
		}
	],
	images: []
});
const base = quizBase(
	{
		id: quizId,
		title: 'Sample exam',
		quiz: quiz([
			{
				title: 'Fixed costs',
				questions: [
					{
						...question('c01p01q01', `![Curve](image:${figure}) Mark it: {{t}}`),
						sourceExercise: ref('page:2'),
						explanation: '![Gone](image:other) Because.'
					},
					question('c01p01q02')
				]
			},
			{ title: 'Variable costs', questions: [question('c01p02q01')] }
		])
	},
	[
		quiz([
			{
				title: 'Fixed costs',
				questions: [question('c01p01q01', `![Curve](image:${figure}) Earlier {{t}}`)]
			}
		])
	],
	snapshot
);

describe('base quizzes', () => {
	it('keep the questions without their source exercises, pointing pictures at the sources', () => {
		expect(base.title).toBe('Sample exam (3)');
		const [first, second] = base.chapters[0].parts[0].questions;
		expect(first).not.toHaveProperty('sourceExercise');
		expect(first.body).toBe(`![Curve](asset:${figure}) Mark it: {{t}}`);
		expect(first.explanation).toBe(' Because.');
		expect(second).toEqual(question('c01p01q02'));
		expect(base.earlier).toEqual([{ part: 'Fixed costs', questions: [' Earlier {{t}}'] }]);
	});
	const match = (entries: { id: string; locators: string[] }[]) => ({
		questions: entries.map(({ id, locators }) => ({
			id,
			topic: `Topic ${id}`,
			locators: locators.map(ref)
		}))
	});
	it('give each question the sources teach a section and drop parts left empty', () => {
		const outline = baseOutline(
			base,
			match([
				{ id: 'c01p01q01', locators: ['page:1', 'page:9'] },
				{ id: 'c01p01q02', locators: ['page:2'] },
				{ id: 'c01p01q02', locators: ['page:1'] },
				{ id: 'c01p02q01', locators: [] },
				{ id: 'unknown', locators: ['page:1'] }
			]),
			snapshot
		);
		expect(outline.title).toBe('Sample exam (3)');
		expect(outline.chapters).toEqual([
			{
				title: 'Costs',
				parts: [
					{
						title: 'Fixed costs',
						sections: [
							{
								title: 'Topic c01p01q01',
								locators: [ref('page:1')],
								exercises: [],
								baseQuestion: 'c01p01q01'
							},
							{
								title: 'Topic c01p01q02',
								locators: [ref('page:2')],
								exercises: [],
								baseQuestion: 'c01p01q02'
							}
						]
					}
				]
			}
		]);
	});
	it('reject a match that leaves out a question or names only unknown chunks', () => {
		expect(() =>
			baseOutline(base, match([{ id: 'c01p01q01', locators: ['page:1'] }]), snapshot)
		).toThrow('Missing: c01p01q02, c01p02q01.');
		expect(() =>
			baseOutline(
				base,
				match([
					{ id: 'c01p01q01', locators: ['page:9'] },
					{ id: 'c01p01q02', locators: ['page:1'] },
					{ id: 'c01p02q01', locators: [] }
				]),
				snapshot
			)
		).toThrow('These questions name no chunk of sources.json: c01p01q01.');
		const none = match(['c01p01q01', 'c01p01q02', 'c01p02q01'].map((id) => ({ id, locators: [] })));
		expect(() => baseOutline(base, none, snapshot)).toThrow('teach nothing the base quiz asks');
	});
	it('match again with the reason when a match is rejected', async () => {
		const answers = [
			match([{ id: 'c01p01q01', locators: ['page:1'] }]),
			match(['c01p01q01', 'c01p01q02', 'c01p02q01'].map((id) => ({ id, locators: ['page:2'] })))
		];
		const ask = vi.fn(async () => answers.shift()) as unknown as Ask;
		const outline = await matchBase(ask, base, snapshot);
		expect(outline.chapters[0].parts.map((part) => part.sections.length)).toEqual([2, 1]);
		expect(vi.mocked(ask).mock.calls[1][0]).toContain('Missing: c01p01q02, c01p02q01.');
	});
	it('give each batch the base questions of its sections and what earlier quizzes asked', () => {
		const outline = baseOutline(
			base,
			match(['c01p01q01', 'c01p01q02', 'c01p02q01'].map((id) => ({ id, locators: ['page:1'] }))),
			snapshot
		);
		const [fixed, variable] = sectionBatches(outline);
		const data = basePartData(base, outline, fixed);
		expect(data.baseQuestions.map((item) => [item.section, item.id])).toEqual([
			[1, 'c01p01q01'],
			[2, 'c01p01q02']
		]);
		expect(data.earlier).toEqual([' Earlier {{t}}']);
		expect(basePartData(base, outline, variable)).toMatchObject({
			baseQuestions: [{ section: 3, id: 'c01p02q01' }],
			earlier: []
		});
	});
	it('mention earlier quizzes only when there are some', () => {
		expect(baseTask(false, true, 1)).toContain('earlier in part.json');
		expect(baseTask(false, false, 1)).not.toContain('earlier in part.json');
	});
	it('ask other questions on the topic area, as many per base question as chosen', () => {
		const one = baseTask(false, false, 1);
		const three = baseTask(false, false, 3);
		for (const task of [one, three])
			expect(task).toContain('on the same topic area that clearly differ from the base question');
		expect(one).toContain('For each section write one question on');
		expect(one).not.toContain('differ clearly from one another');
		expect(three).toContain('For each section write 3 questions, one after another, on');
		expect(three).toContain('The questions of a section also differ clearly from one another.');
	});
});
