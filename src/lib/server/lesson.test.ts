import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Snapshot } from '../domain';
import { writeLesson, type LessonRun } from './lesson';
import { ProviderLimit } from './config';
import { jobCheckpoint } from './job-checkpoints';
import { outputDir, outputImagePath } from './outline';

const materialId = '00000000-0000-4000-8000-000000000001';
const jobId = '00000000-0000-4000-8000-0000000000aa';
const ref = (locator: string) => ({ materialId, locator });
const snapshot: Snapshot = [
	{
		id: materialId,
		name: 'Script',
		chunks: [
			{ locator: 'page:1', kind: 'text', text: 'Rentability relates profit to capital.' },
			{ locator: 'page:2', kind: 'text', text: 'Liquidity keeps a company able to pay.' }
		],
		exercises: [],
		figures: []
	}
];
const section = (title: string, locator: string) => ({
	title,
	locators: [ref(locator)],
	exercises: []
});
/** A chapter divided into two parts, then an undivided one. */
const outline = {
	title: 'Key figures',
	chapters: [
		{
			title: 'Rentability',
			parts: [
				{ title: 'Profit', sections: [section('Profit and capital', 'page:1')] },
				{ title: 'Margins', sections: [section('Margins', 'page:1')] }
			]
		},
		{
			title: 'Liquidity',
			parts: [{ title: 'Liquidity', sections: [section('Able to pay', 'page:2')] }]
		}
	]
};
/** One written section per call, as the batches of this outline hold one section each. */
const batch = (title: string, locator: string) => ({
	sections: [
		{
			title,
			beats: [
				{
					narration: `${title} in a picture.`,
					slide: { kind: 'illustration', prompt: `A diagram of ${title}`, caption: title }
				},
				{ narration: 'And in words.', slide: { kind: 'content', markdown: '- One point' } }
			],
			questions: [],
			citations: [ref(locator)]
		}
	]
});
const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(16)]);

describe('lesson writing', () => {
	let data: string;
	let saved: string | undefined;
	beforeEach(async () => {
		saved = process.env.DATA_DIR;
		data = await mkdtemp(join(tmpdir(), 'studyloom-lesson-'));
		process.env.DATA_DIR = data;
	});
	afterEach(async () => {
		if (saved === undefined) delete process.env.DATA_DIR;
		else process.env.DATA_DIR = saved;
		await rm(data, { recursive: true, force: true });
	});
	const run = (ask: LessonRun['ask'], illustrate?: LessonRun['illustrate']): LessonRun => ({
		jobId,
		workspace: join(data, 'jobs', jobId),
		snapshot,
		coverage: 'standard',
		styles: ['choice', 'embedded', 'written'],
		signal: AbortSignal.timeout(10_000),
		progress: () => {},
		ask,
		writeData: async () => {},
		illustrate
	});

	it('pays for no section and no illustration twice when a run is repeated', async () => {
		const job = {
			id: jobId,
			kind: 'lesson',
			status: 'failed',
			materialId: null,
			outputId: null,
			payload: {},
			review: null
		} as const;
		expect(await jobCheckpoint(job)).toBeUndefined();
		const answers: unknown[] = [
			outline,
			batch('Profit and capital', 'page:1'),
			new ProviderLimit('Claude', null, 'Your Claude usage limit is reached.'),
			batch('Margins', 'page:1'),
			batch('Able to pay', 'page:2')
		];
		const ask = vi.fn(async () => {
			const next = answers.shift();
			if (next instanceof Error) throw next;
			return next;
		}) as unknown as LessonRun['ask'];
		const illustrate = vi
			.fn<NonNullable<LessonRun['illustrate']>>()
			.mockResolvedValueOnce({ data: png, mimeType: 'image/png' })
			.mockRejectedValueOnce(new Error('The Gemini image quota is used up.'));
		await expect(writeLesson(run(ask, illustrate))).rejects.toThrow('usage limit');
		expect(ask).toHaveBeenCalledTimes(3);
		expect(await jobCheckpoint(job)).toEqual({ unit: 'sections', saved: 1, total: 3, next: 2 });

		// The second run writes the missing sections, then stops at the second picture.
		await expect(writeLesson(run(ask, illustrate))).rejects.toThrow('quota');
		expect(ask).toHaveBeenCalledTimes(5);
		expect(vi.mocked(ask).mock.calls[3][0]).toContain('one chapter of an illustrated lesson');
		expect(await jobCheckpoint(job)).toEqual({
			unit: 'illustrations',
			saved: 1,
			total: 3,
			next: 2
		});
		expect(await readFile(outputImagePath(jobId, 'gen-c01s01b1'))).toEqual(png);

		// The third run finds the outline, every section and the first picture already there.
		illustrate.mockResolvedValue({ data: png, mimeType: 'image/png' });
		const { lesson, content } = await writeLesson(run(ask, illustrate));
		expect(ask).toHaveBeenCalledTimes(5);
		expect(illustrate).toHaveBeenCalledTimes(4);
		expect(await jobCheckpoint(job)).toEqual({
			unit: 'illustrations',
			saved: 3,
			total: 3,
			next: null
		});
		expect(illustrate.mock.calls[2][0]).toBe('A diagram of Margins');
		// Sections are numbered within their chapter, across its parts.
		expect(lesson.images.map((image) => image.id)).toEqual([
			'gen-c01s01b1',
			'gen-c01s02b1',
			'gen-c02s01b1'
		]);
		const [rentability, liquidity] = lesson.chapters;
		expect(rentability.parts.map((part) => [part.id, part.title])).toEqual([
			['c01p01', 'Profit'],
			['c01p02', 'Margins']
		]);
		expect(rentability.parts[1].sections[0].id).toBe('c01s02');
		expect(rentability.parts[1].sections[0].beats.map((beat) => beat.id)).toEqual([
			'c01s02b1',
			'c01s02b2'
		]);
		expect(liquidity.parts[0].sections[0].beats[0].slide).toEqual({
			kind: 'image',
			image: 'gen-c02s01b1',
			caption: 'Able to pay'
		});
		expect(content).toContain('## 1. Rentability');
		expect(content).toContain('### Part 2: Margins');
		expect(content).not.toContain('Part 1: Liquidity');
		expect(outputDir(jobId)).toContain(data);
	});
	it('sends an illustration back when illustrations are switched off', async () => {
		const plain = {
			sections: [
				{
					...batch('Profit and capital', 'page:1').sections[0],
					beats: [{ narration: 'In words.', slide: { kind: 'content', markdown: '- Point' } }]
				}
			]
		};
		const single = {
			...outline,
			chapters: [{ title: 'Rentability', parts: [outline.chapters[0].parts[0]] }]
		};
		const answers = [single, batch('Profit and capital', 'page:1'), plain];
		const ask = vi.fn(async () => answers.shift()) as unknown as LessonRun['ask'];
		const { lesson } = await writeLesson(run(ask));
		expect(ask).toHaveBeenCalledTimes(3);
		expect(vi.mocked(ask).mock.calls[2][0]).toContain('Illustrations are switched off');
		expect(lesson.images).toEqual([]);
	});
	it('drops a broken question of a section instead of writing the section again', async () => {
		const single = {
			...outline,
			chapters: [{ title: 'Rentability', parts: [outline.chapters[0].parts[0]] }]
		};
		const asked = (body: string) => ({
			id: 'q',
			body,
			fields: [{ id: 't', type: 'toggle', points: 1, correct: true, why: 'Marked.' }],
			explanation: '',
			citations: [ref('page:1')],
			after: 1
		});
		const draft = batch('Profit and capital', 'page:1');
		const written = {
			sections: [
				{
					...draft.sections[0],
					beats: [draft.sections[0].beats[1]],
					questions: [
						asked('Profit relates to capital: {{t}}'),
						asked('![Chart](https://example.com/chart.png) {{t}}')
					]
				}
			]
		};
		const answers = [single, written];
		const ask = vi.fn(async () => answers.shift()) as unknown as LessonRun['ask'];
		const { lesson } = await writeLesson(run(ask));
		expect(ask).toHaveBeenCalledTimes(2);
		const [kept] = lesson.chapters[0].parts[0].sections;
		expect(kept.questions.map((question) => question.body)).toEqual([
			'Profit relates to capital: {{t}}'
		]);
	});
	it('asks each question after the beat it names, in that order', async () => {
		const single = {
			...outline,
			chapters: [{ title: 'Rentability', parts: [outline.chapters[0].parts[0]] }]
		};
		const asked = (body: string, after: number) => ({
			id: 'q',
			body: `${body} {{t}}`,
			fields: [{ id: 't', type: 'toggle', points: 1, correct: true, why: 'Marked.' }],
			explanation: '',
			citations: [ref('page:1')],
			after
		});
		const draft = batch('Profit and capital', 'page:1');
		const words = draft.sections[0].beats[1];
		const written = {
			sections: [
				{
					...draft.sections[0],
					beats: [words, words],
					questions: [asked('Both', 2), asked('First', 1), asked('Beyond', 4)]
				}
			]
		};
		const answers = [single, written];
		const ask = vi.fn(async () => answers.shift()) as unknown as LessonRun['ask'];
		const { lesson } = await writeLesson(run(ask));
		expect(ask).toHaveBeenCalledTimes(2);
		const [placed] = lesson.chapters[0].parts[0].sections;
		// A question placed past the last beat is asked after it.
		expect(placed.questions.map(({ body, after }) => [body, after])).toEqual([
			['First {{t}}', 1],
			['Both {{t}}', 2],
			['Beyond {{t}}', 2]
		]);
	});
	it('asks the exercises a section left out before the section is saved', async () => {
		const job = {
			id: jobId,
			kind: 'lesson',
			status: 'failed',
			materialId: null,
			outputId: null,
			payload: {},
			review: null
		} as const;
		// More exercises than a section once allowed questions.
		const exercises = Array.from({ length: 13 }, (_, i) => `page:3#${i + 1}`);
		const practice: Snapshot = [
			{
				...snapshot[0],
				chunks: [
					...snapshot[0].chunks,
					...exercises.map((locator) => ({ locator, kind: 'exercise' as const, text: locator }))
				],
				exercises: exercises.map((locator) => ({
					set: 'Exercises',
					chapter: 'Practice',
					label: locator,
					chunks: [locator],
					solutions: [],
					context: []
				}))
			}
		];
		const review = { ...section('Practice', 'page:1'), exercises: exercises.map(ref) };
		const single = {
			title: 'Key figures',
			chapters: [{ title: 'Practice', parts: [{ title: 'Practice', sections: [review] }] }]
		};
		const asking = (locator: string) => ({
			id: 'q',
			body: `${locator}: {{t}}`,
			fields: [{ id: 't', type: 'toggle', points: 1, correct: true, why: 'Marked.' }],
			explanation: '',
			citations: [ref('page:1')],
			sourceExercise: ref(locator)
		});
		const written = () => {
			const draft = batch('Practice', 'page:1');
			const words = draft.sections[0].beats[1];
			draft.sections[0].beats = [words, words];
			const questions = exercises.slice(0, 11).map((locator) => ({ ...asking(locator), after: 1 }));
			return { sections: [{ ...draft.sections[0], questions }] };
		};
		const answers: unknown[] = [
			single,
			written(),
			new ProviderLimit('Claude', null, 'Your Claude usage limit is reached.'),
			written(),
			{ questions: [asking('page:3#12')] },
			{ questions: [asking('page:3#13')] }
		];
		const ask = vi.fn(async () => {
			const next = answers.shift();
			if (next instanceof Error) throw next;
			return next;
		}) as unknown as LessonRun['ask'];
		const comprehensive = (): LessonRun => ({
			...run(ask),
			snapshot: practice,
			coverage: 'comprehensive'
		});
		await expect(writeLesson(comprehensive())).rejects.toThrow('usage limit');
		// The section is not saved while exercises are missing.
		expect(await jobCheckpoint(job)).toEqual({ unit: 'sections', saved: 0, total: 1, next: 1 });

		const { lesson } = await writeLesson(comprehensive());
		expect(ask).toHaveBeenCalledTimes(6);
		// After the section itself, one call for both left-out exercises, then one for the rest.
		const [both, rest] = vi
			.mocked(ask)
			.mock.calls.slice(4)
			.map(([task]) => task as string);
		expect(both).toContain(`${materialId} page:3#12, ${materialId} page:3#13.`);
		expect(rest).toContain(`${materialId} page:3#13.`);
		expect(rest).not.toContain('page:3#12');
		const questions = lesson.chapters[0].parts[0].sections[0].questions;
		expect(questions.map((question) => question.sourceExercise?.locator)).toEqual(exercises);
		expect(questions.at(-1)?.id).toBe('c01s01q13');
		// The exercises asked later follow the last beat.
		expect(questions.map((question) => question.after)).toEqual([...Array(11).fill(1), 2, 2]);
	});
});
