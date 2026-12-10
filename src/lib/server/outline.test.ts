import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { Question, QuestionStyle, Snapshot } from '../domain';
import { ClaudeRunFailed } from './claude';
import { ProviderLimit } from './config';
import {
	InvalidResult,
	askLeftOut,
	batchData,
	checkQuestions,
	checked,
	exerciseOutline,
	figuresIn,
	sectionBatches,
	sectionsIn,
	studyMaterial,
	unasked,
	repairOutline,
	useOutputImages,
	writeOutlined,
	type Ask,
	type Outline,
	type SectionOutline
} from './outline';

const materialId = '00000000-0000-4000-8000-000000000001';
const figure = '11111111-1111-4111-8111-111111111111';
const snapshot: Snapshot = [
	{
		id: materialId,
		name: 'Script',
		chunks: [
			{ locator: 'page:1', kind: 'text', text: 'Markets.' },
			{ locator: 'page:2', kind: 'text', text: 'Companies and their partners.' },
			{ locator: 'page:3#1', kind: 'exercise', text: '1. Which market?' },
			{ locator: 'page:3#2', kind: 'exercise', text: '2. Which partner?' },
			{ locator: 'page:5', kind: 'exercise', text: '2. (continued) Which customer?' },
			{ locator: 'page:9', kind: 'solution', text: '1. - [x] Sales market' }
		],
		exercises: [
			{
				set: 'Chapter exercises',
				chapter: 'Markets',
				label: 'Exercise 1',
				chunks: ['page:3#1'],
				solutions: ['page:9'],
				context: []
			},
			{
				set: 'Case work',
				chapter: 'Partners',
				label: 'Exercise 2',
				chunks: ['page:3#2', 'page:5'],
				solutions: [],
				context: ['page:2']
			}
		],
		figures: [{ id: figure, label: 'Cycle', locator: 'page:1', mimeType: 'image/png' }]
	}
];
const ref = (locator: string) => ({ materialId, locator });
const outline = (exercises: string[], locators = ['page:1', 'page:2']) => ({
	title: 'Script',
	chapters: [
		{ title: 'Markets', parts: [{ title: 'Markets', sections: [section('Basics', 0, locators)] }] },
		{
			title: 'Partners',
			parts: [{ title: 'Partners', sections: [section('Review', 0, ['page:2'], exercises)] }]
		}
	]
});
function section(
	title: string,
	exerciseCount = 0,
	locators = ['page:1'],
	exercises = Array.from({ length: exerciseCount }, (_, i) => `page:3#${i + 1}`)
): SectionOutline {
	return { title, locators: locators.map(ref), exercises: exercises.map(ref) };
}

describe('outlines', () => {
	const exercisesOf = (value: Outline) =>
		value.chapters.flatMap((chapter) =>
			chapter.parts.flatMap((part) =>
				part.sections.map((item) => [item.title, item.exercises.map((e) => e.locator)])
			)
		);
	it('drop chunks the sources do not have and exercises assigned wrongly or twice', () => {
		const mended = outline(['page:1', 'page:3#1', 'page:3#1'], ['page:7', 'page:1']);
		repairOutline(mended, snapshot, 'standard');
		expect(mended.chapters[0].parts[0].sections[0].locators).toEqual([ref('page:1')]);
		expect(exercisesOf(mended)).toEqual([
			['Basics', []],
			['Review', ['page:3#1']]
		]);
		expect(() => repairOutline(outline([], ['page:7']), snapshot, 'standard')).toThrow(
			'Basics names no chunk'
		);
	});
	it('place an exercise left out at comprehensive coverage beside the chunks around it', () => {
		const left = outline(['page:3#2']);
		repairOutline(left, snapshot, 'comprehensive');
		// page:2, the chunk before page:3#1, is taught first in Basics.
		expect(exercisesOf(left)).toEqual([
			['Basics', ['page:3#1']],
			['Review', ['page:3#2']]
		]);
		const after: Outline = {
			title: 'Script',
			chapters: [
				{ title: 'Keys', parts: [{ title: 'Keys', sections: [section('Keys', 0, ['page:9'])] }] }
			]
		};
		repairOutline(after, snapshot, 'comprehensive');
		expect(exercisesOf(after)).toEqual([['Keys', ['page:3#1', 'page:3#2']]]);
		const standard = outline([]);
		repairOutline(standard, snapshot, 'standard');
		expect(exercisesOf(standard)).toEqual([
			['Basics', []],
			['Review', []]
		]);
	});
	it('name an exercise by its first chunk when a later chunk or its solution is assigned', () => {
		const named = outline(['page:9', 'page:5', 'page:3#2']);
		repairOutline(named, snapshot, 'standard');
		expect(exercisesOf(named)).toEqual([
			['Basics', []],
			['Review', ['page:3#1', 'page:3#2']]
		]);
	});
	it('of exercises alone hold a chapter per run of a source chapter and a part per set', () => {
		const exercise = (locator: string, chapter: string, set: string) => ({
			set,
			chapter,
			label: locator,
			chunks: [locator],
			solutions: [],
			context: []
		});
		const practice = exerciseOutline([
			{
				...snapshot[0],
				exercises: [
					snapshot[0].exercises[0],
					exercise('page:3#2', 'Markets', 'Case work'),
					exercise('page:5', 'Markets', 'Chapter exercises'),
					exercise('page:9', 'Partners', 'Chapter exercises')
				]
			}
		]);
		expect(practice.title).toBe('Script: Chapter exercises, Case work');
		expect(
			practice.chapters.map((chapter) => [
				chapter.title,
				chapter.parts.map((part) => [part.title, part.sections.map((item) => item.title)])
			])
		).toEqual([
			[
				'Markets',
				[
					['Chapter exercises', ['Exercise 1', 'page:5']],
					['Case work', ['page:3#2']]
				]
			],
			['Partners', [['Chapter exercises', ['page:9']]]]
		]);
		// A section names the exercise, its chunks, its solution and the text it relies on.
		expect(exerciseOutline(snapshot).chapters[1].parts[0].sections[0]).toEqual({
			title: 'Exercise 2',
			locators: [ref('page:3#2'), ref('page:5'), ref('page:2')],
			exercises: [ref('page:3#2')]
		});
		expect(() => exerciseOutline([{ ...snapshot[0], exercises: [] }])).toThrow('no exercises');
	});
});

describe('part.json', () => {
	it('holds the text of every chunk its sections and exercises name, once and in order', () => {
		const written: Outline = {
			title: 'Script',
			chapters: [
				{
					title: 'Partners',
					parts: [
						{
							title: 'Partners',
							sections: [section('Cases', 0, ['page:2', 'page:1'], ['page:3#2'])]
						}
					]
				}
			]
		};
		const [batch] = sectionBatches(written);
		const data = batchData(written, batch, snapshot);
		expect(data.chunks.map((chunk) => chunk.locator)).toEqual([
			'page:1',
			'page:2',
			'page:3#2',
			'page:5'
		]);
		expect(data.chunks[2]).toEqual({
			materialId,
			locator: 'page:3#2',
			kind: 'exercise',
			text: '2. Which partner?'
		});
		expect(data.sections[0].exercises).toEqual([
			{
				...ref('page:3#2'),
				label: 'Exercise 2',
				chunks: ['page:3#2', 'page:5'],
				solutions: [],
				context: ['page:2']
			}
		]);
	});
});

describe('staged writing', () => {
	it('writes along a given outline and adds part data to part.json', async () => {
		const data = await mkdtemp(join(tmpdir(), 'studyloom-outline-'));
		vi.stubEnv('DATA_DIR', data);
		try {
			const parts: Record<string, unknown>[] = [];
			const ask = vi.fn(async () => ({ written: true })) as unknown as Ask;
			const given = exerciseOutline(snapshot);
			const result = await writeOutlined(
				{
					jobId: '33333333-3333-4333-8333-333333333333',
					signal: AbortSignal.timeout(10_000),
					progress: () => {},
					ask,
					writeData: async (name, value) => {
						if (name === 'part.json') parts.push(value as Record<string, unknown>);
					}
				},
				snapshot,
				{
					purpose: 'a quiz',
					coverage: 'standard',
					outline: () => given,
					partData: (batch, outline) => ({ part: outline.chapters[batch.chapter].title }),
					schema: z.object({ written: z.boolean() }),
					task: () => 'Write.',
					check: () => {}
				}
			);
			expect(result.outline).toEqual(given);
			expect(ask).toHaveBeenCalledTimes(result.batches.length);
			expect(parts.map((part) => part.part)).toEqual(['Markets', 'Partners']);
			expect(parts[0]).toHaveProperty('sections');
		} finally {
			vi.unstubAllEnvs();
			await rm(data, { recursive: true, force: true });
		}
	});
});

describe('section batches', () => {
	const titles = (count: number, prefix: string, exercises = 0) =>
		Array.from({ length: count }, (_, i) => section(`${prefix}${i + 1}`, exercises));
	const large: Outline = {
		title: 'Script',
		chapters: [
			{
				title: 'One',
				parts: [
					{ title: 'One A', sections: titles(8, 'a') },
					{ title: 'One B', sections: titles(3, 'b') }
				]
			},
			{
				title: 'Two',
				parts: [{ title: 'Two', sections: [...titles(2, 'c', 5), section('d', 13)] }]
			}
		]
	};
	it('hold at most six sections and twelve exercises and never cross a part', () => {
		const batches = sectionBatches(large);
		expect(batches.map((batch) => [batch.chapter, batch.part, batch.sections.length])).toEqual([
			[0, 0, 6],
			[0, 0, 2],
			[0, 1, 3],
			// Two sections of five exercises fit together; one of thirteen is written alone.
			[1, 0, 2],
			[1, 0, 1]
		]);
		// Sections count within their chapter, across its parts, and across the whole outline.
		expect(batches[2].sections.map(({ index, number }) => [index, number])).toEqual([
			[8, 9],
			[9, 10],
			[10, 11]
		]);
		expect(batches[3].sections[0]).toMatchObject({ index: 0, number: 12 });
		expect(sectionsIn(batches, 2)).toBe(8);
		expect(sectionsIn(batches, batches.length)).toBe(14);
	});
});

/** A question with one cell to mark, asking an exercise when one is given. */
const question = (exercise?: string): Question => ({
	id: 'q',
	body: 'Mark it: {{t}}',
	fields: [{ id: 't', type: 'toggle', points: 1, correct: true, why: 'The cell belongs marked.' }],
	explanation: 'The sources say so, so the cell is marked.',
	citations: [{ ...ref('page:1'), quote: 'Invented' }],
	...(exercise && { sourceExercise: ref(exercise) })
});
const styles: QuestionStyle[] = ['choice', 'embedded', 'written'];
const exercises = [ref('page:3#1'), ref('page:3#2')];

describe('questions', () => {
	it('leave assigned exercises to be asked later and keep only supported citations', () => {
		const questions = [question('page:3#1'), question()];
		const kept = checkQuestions(questions, { snapshot, styles, exercises, max: 4 });
		expect(kept).toEqual(questions);
		expect(kept[0].citations).toEqual([ref('page:1')]);
		expect(unasked(kept, exercises)).toEqual([ref('page:3#2')]);
	});
	it('drop broken questions and keep the rest', () => {
		const misplaced = { ...question('page:3#2'), body: 'Mark it: {{t}} and {{t}}' };
		const uncited = { ...question('page:3#1'), citations: [ref('page:7')] };
		const good = question('page:3#1');
		const context = { snapshot, styles, exercises, exercisesOnly: true, max: 8 };
		const kept = checkQuestions(
			[misplaced, question(), uncited, good, question('page:9')],
			context
		);
		expect(kept).toEqual([good]);
		expect(unasked(kept, exercises)).toEqual([ref('page:3#2')]);
		expect(() => checkQuestions([misplaced, question()], context)).toThrow(
			'Question 1: The body must contain {{t}} exactly once. Question 2 has no sourceExercise'
		);
	});
	it('drop questions without a note on each decision a learner can get wrong', () => {
		const options = (whys: string[]) =>
			whys.map((why, i) => ({ id: `o${i}`, text: `Option ${i}`, why }));
		const choices = (whys: string[], dropdownWhy: string): Question => ({
			...question(),
			body: '{{pick}} {{row}} {{many}} {{essay}}',
			fields: [
				{
					id: 'pick',
					type: 'select',
					display: 'radio',
					points: 1,
					options: options(whys),
					correct: 'o0',
					why: ''
				},
				{
					id: 'row',
					type: 'select',
					display: 'dropdown',
					points: 1,
					options: options(['', '']),
					correct: 'o1',
					why: dropdownWhy
				},
				{ id: 'many', type: 'multiselect', points: 1, options: options(whys), correct: ['o1'] },
				{ id: 'essay', type: 'essay', points: 1, modelAnswer: 'Because.', rubric: '' }
			]
		});
		const noted = choices(['Right because.', 'Wrong because.'], 'The row belongs to o1.');
		const context = { snapshot, styles, exercises, max: 8 };
		expect(checkQuestions([noted], context)).toEqual([noted]);
		const unnoted = { ...question(), fields: [{ ...question().fields[0], why: ' ' }] };
		expect(() => checkQuestions([unnoted], context)).toThrow('Question 1: give t a why.');
		expect(() =>
			checkQuestions([choices(['Right because.', ''], 'The row belongs to o1.')], context)
		).toThrow('Question 1: give every option of pick a why.');
		expect(() =>
			checkQuestions([choices(['Right because.', 'Wrong because.'], '')], context)
		).toThrow('Question 1: give row a why.');
	});
	it('drop questions without a worked explanation', () => {
		const context = { snapshot, styles, exercises, max: 4 };
		const unexplained = { ...question(), explanation: ' ' };
		const explained = question();
		expect(checkQuestions([unexplained, explained], context)).toEqual([explained]);
		expect(() => checkQuestions([unexplained], context)).toThrow(
			'Question 1: write an explanation.'
		);
	});
	it('ask the exercises a batch left out, each call only those still missing', async () => {
		const answers = [
			{ questions: [question('page:3#1'), question()] },
			{ questions: [question('page:3#2')] }
		];
		const ask = vi.fn(async () => answers.shift()) as unknown as Ask;
		const added = await askLeftOut(ask, exercises, { snapshot, styles, exercises: 'whole' });
		// The question that asks no exercise is dropped, not the call.
		expect(added.map((item) => item.sourceExercise?.locator)).toEqual(['page:3#1', 'page:3#2']);
		const second = vi.mocked(ask).mock.calls[1][0] as string;
		expect(second).toContain(`${materialId} page:3#2`);
		expect(second).not.toContain('page:3#1');
	});
	it('stop asking left-out exercises when a call asks none of them', async () => {
		const ask = vi.fn(async () => ({ questions: [] })) as unknown as Ask;
		await expect(
			askLeftOut(ask, exercises, { snapshot, styles, exercises: 'whole' })
		).rejects.toThrow('2 assigned exercises have no question: page:3#1, page:3#2.');
		expect(ask).toHaveBeenCalledTimes(1);
	});
});

describe('checked calls', () => {
	it('send a rejected result or one that does not fit its schema back with the reason', async () => {
		const produce = vi
			.fn<(feedback: string) => Promise<string>>()
			.mockRejectedValueOnce(new InvalidResult('questions.0.body: Use {{t}} exactly once.'))
			.mockResolvedValueOnce('wrong')
			.mockResolvedValueOnce('fixed');
		const check = (value: string) => {
			if (value === 'wrong') throw new Error('Cite the sources.');
		};
		await expect(checked(produce, check)).resolves.toBe('fixed');
		expect(produce.mock.calls[1][0]).toContain('questions.0.body: Use {{t}} exactly once.');
		expect(produce.mock.calls[2][0]).toContain('Cite the sources.');
		const invalid = vi.fn(async () => {
			throw new InvalidResult('Still invalid.');
		});
		await expect(checked(invalid, () => {})).rejects.toThrow('Still invalid.');
		expect(invalid).toHaveBeenCalledTimes(3);
	});
	it('make a run again that ended without a result', async () => {
		const produce = vi
			.fn<(feedback: string) => Promise<string>>()
			.mockRejectedValueOnce(new ClaudeRunFailed('Claude used all its steps without finishing.'))
			.mockResolvedValueOnce('done');
		await expect(checked(produce, () => {})).resolves.toBe('done');
		expect(produce.mock.calls[1][0]).toBe('');
	});
	it('stop at once when the call fails in a way another try cannot fix', async () => {
		const produce = vi.fn(async () => {
			throw new ProviderLimit('Claude', null, 'Your Claude usage limit is reached.');
		});
		await expect(checked(produce, () => {})).rejects.toThrow('usage limit');
		expect(produce).toHaveBeenCalledTimes(1);
	});
});

describe('figures in generated text', () => {
	it('allow only figures of the sources and point them at the output', () => {
		const text = `See ![Cycle](asset:${figure}).`;
		expect(figuresIn(text, snapshot)).toEqual([figure]);
		expect(useOutputImages(text)).toBe(`See ![Cycle](image:${figure}).`);
		expect(() => figuresIn('![x](https://example.com/x.png)', snapshot)).toThrow('not a figure');
		expect(() => figuresIn('![x](asset:22222222-2222-4222-8222-222222222222)', snapshot)).toThrow(
			'not a figure'
		);
	});
});

describe('study material', () => {
	const pictured: Snapshot = [
		{
			...snapshot[0],
			chunks: [
				...snapshot[0].chunks,
				{
					locator: 'page:4',
					kind: 'text',
					text: `Before.\n\n![Cycle](asset:${figure})\n\nThe cycle of money and goods.`
				}
			]
		}
	];
	const sets = ['Chapter exercises', 'Case work'];
	it('leaves out exercises with their solutions', () => {
		const [source] = studyMaterial(pictured, { exercises: false, sets, figures: true });
		expect(source.chunks.map((chunk) => chunk.locator)).toEqual(['page:1', 'page:2', 'page:4']);
		expect(source.exercises).toEqual([]);
		expect(source.figures).toEqual(pictured[0].figures);
	});
	it('keeps only the exercises of the chosen sets', () => {
		const [source] = studyMaterial(pictured, {
			exercises: true,
			sets: ['Case work'],
			figures: true
		});
		expect(source.chunks.map((chunk) => chunk.locator)).toEqual([
			'page:1',
			'page:2',
			'page:3#2',
			'page:5',
			'page:4'
		]);
		expect(source.exercises.map((exercise) => exercise.label)).toEqual(['Exercise 2']);
	});
	it('leaves out figures and their references', () => {
		const [source] = studyMaterial(pictured, { exercises: true, sets, figures: false });
		expect(source.figures).toEqual([]);
		expect(source.chunks).toHaveLength(7);
		expect(source.chunks.at(-1)!.text).toBe('Before.\n\n\n\nThe cycle of money and goods.');
	});
});
