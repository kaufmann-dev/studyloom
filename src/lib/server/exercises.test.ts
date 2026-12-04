import { describe, expect, it, vi } from 'vitest';
import type { ChunkKind } from '../domain';
import { exerciseMap, settleSort, sortExercises, type ExerciseSort } from './exercises';
import type { Ask } from './outline';

const chunk = (locator: string, kind: ChunkKind, text: string) => ({ locator, kind, text });
const chunks = [
	chunk('page:1#1', 'text', '# Markets\n\nC. Questions on the chapter'),
	chunk('page:1#2', 'exercise', '1. What is a market?'),
	chunk('page:2#1', 'text', 'Case: a bakery sells bread and cakes.'),
	chunk('page:2#2', 'exercise', '1. Which market does the bakery serve?'),
	chunk('page:3', 'exercise', '1. (continued) Which partners does it have?'),
	chunk('page:4#1', 'exercise', '2. Explain all marked terms.'),
	chunk('page:9#1', 'solution', '## Solution 1\n\n- [x] Sales market')
];
const exercise = (fields: Partial<ExerciseSort['exercises'][number]>) => ({
	set: 'Chapter exercises',
	chapter: 'Markets',
	label: 'Exercise 1',
	chunks: [],
	solutions: [],
	context: [],
	...fields
});

describe('sorting exercises', () => {
	it('lists each chunk with its headings and how it begins', () => {
		const [heading, task] = exerciseMap(chunks);
		expect(heading).toEqual({
			locator: 'page:1#1',
			kind: 'text',
			headings: ['# Markets'],
			opening: 'C. Questions on the chapter'
		});
		expect(task.opening).toBe('1. What is a market?');
	});
	it('mends what it can and sets each chunk kind as the sort decided', () => {
		const sorted = settleSort(
			{
				exercises: [
					exercise({
						label: 'Exercise 1',
						chunks: ['page:3', 'page:2#2', 'page:77'],
						solutions: ['page:9#1', 'page:2#2'],
						context: ['page:2#1', 'page:3']
					}),
					// Its only chunk is already the first exercise's, so it is dropped.
					exercise({ label: 'Twice', chunks: ['page:3'] })
				],
				text: ['page:1#2', 'page:4#1']
			},
			chunks
		);
		expect(sorted.exercises).toEqual([
			exercise({
				label: 'Exercise 1',
				chunks: ['page:2#2', 'page:3'],
				solutions: ['page:9#1'],
				context: ['page:2#1']
			})
		]);
		expect(sorted.chunks.map((item) => [item.locator, item.kind])).toEqual([
			['page:1#1', 'text'],
			['page:1#2', 'text'],
			['page:2#1', 'text'],
			['page:2#2', 'exercise'],
			['page:3', 'exercise'],
			['page:4#1', 'text'],
			['page:9#1', 'solution']
		]);
	});
	it('rejects a sort that leaves a candidate unplaced', () => {
		expect(() =>
			settleSort({ exercises: [exercise({ chunks: ['page:2#2'] })], text: ['page:1#2'] }, chunks)
		).toThrow(
			'3 chunks of kind exercise or solution are in no exercise and not under text: page:3, page:4#1, page:9#1.'
		);
	});
	it('asks only when extraction found exercises or solutions, and again when rejected', async () => {
		const written: string[] = [];
		const write = async (name: string) => {
			written.push(name);
		};
		const ask = vi.fn() as unknown as Ask;
		const plain = [chunk('page:1', 'text', 'Markets.')];
		expect(await sortExercises(ask, plain, write)).toEqual({ exercises: [], chunks: plain });
		expect(ask).not.toHaveBeenCalled();

		const results: ExerciseSort[] = [
			{ exercises: [], text: [] },
			{
				exercises: [exercise({ chunks: ['page:2#2', 'page:3'], solutions: ['page:9#1'] })],
				text: ['page:1#2', 'page:4#1']
			}
		];
		const answer = vi.fn(async () => results.shift()) as unknown as Ask;
		const sorted = await sortExercises(answer, chunks, write);
		expect(written).toEqual(['exercise-map.json', 'chunks.json']);
		expect(vi.mocked(answer).mock.calls[1][0]).toContain('in no exercise and not under text');
		expect(sorted.exercises.map((item) => item.chunks)).toEqual([['page:2#2', 'page:3']]);
		expect(sorted.chunks.filter((item) => item.kind !== 'text')).toHaveLength(3);
	});
});
