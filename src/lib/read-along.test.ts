import { describe, expect, it } from 'vitest';
import type { AudioChapter } from './domain';
import { nextStart, previousStart, readAlongView, unitAt } from './read-along';

const chapters: AudioChapter[] = [
	{
		title: 'One',
		startMs: 0,
		parts: [
			{
				title: 'One',
				startMs: 0,
				turns: [
					{
						speaker: 'tutor',
						sentences: [
							{ text: 'First.', startMs: 0 },
							{ text: 'Then a question?', startMs: 2000 }
						],
						endMs: 4000,
						pauseMs: 4000
					},
					{
						speaker: 'learner',
						sentences: [{ text: 'An answer.', startMs: 8000 }],
						endMs: 9000,
						pauseMs: 1000
					}
				]
			}
		]
	},
	{
		title: 'Two',
		startMs: 10000,
		parts: [
			{
				title: 'Two',
				startMs: 10000,
				turns: [
					{
						speaker: 'tutor',
						sentences: [{ text: 'Last.', startMs: 10000 }],
						endMs: 11000,
						pauseMs: 0
					}
				]
			}
		]
	}
];
const { units, chapters: view } = readAlongView(chapters);

describe('Read-along timeline', () => {
	it('numbers sentences and pauses to think in time order', () => {
		expect(units.map((unit) => [unit.kind, unit.startMs, unit.chapter, unit.turn])).toEqual([
			['sentence', 0, 0, 0],
			['sentence', 2000, 0, 0],
			['pause', 4000, 0, 0],
			['sentence', 8000, 0, 1],
			['sentence', 10000, 1, 2]
		]);
		const [first, second] = view[0].parts[0].turns;
		expect(first.sentences.map((sentence) => sentence.unit)).toEqual([0, 1]);
		expect(first.pauseUnit).toBe(2);
		// A short pause is a breath, not a moment to think.
		expect(second.pauseUnit).toBe(-1);
	});
	it('finds the unit playing at a time', () => {
		expect(unitAt(units, 0)).toBe(0);
		expect(unitAt(units, 1999)).toBe(1);
		expect(unitAt(units, 5000)).toBe(2);
		expect(unitAt(units, 60000)).toBe(4);
		expect(unitAt([], 0)).toBe(-1);
		expect(unitAt(units.slice(1), 500)).toBe(-1);
	});
	it('goes back to the start of the sentence, or to the one before near its start', () => {
		expect(previousStart(units, 3600)).toBe(2000);
		expect(previousStart(units, 2500)).toBe(0);
		expect(previousStart(units, 500)).toBe(0);
		// From a pause, back is the question before it.
		expect(previousStart(units, 6000)).toBe(2000);
	});
	it('goes forward to the next sentence, past pauses', () => {
		expect(nextStart(units, 2000)).toBe(8000);
		expect(nextStart(units, 1990)).toBe(8000);
		expect(nextStart(units, 0)).toBe(2000);
		expect(nextStart(units, 10000)).toBeUndefined();
	});
});
