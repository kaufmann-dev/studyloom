import { describe, expect, it } from 'vitest';
import type { Snapshot } from '../domain';
import {
	figuresIn,
	sectionBatches,
	sectionsIn,
	studyMaterial,
	useOutputImages,
	validateOutline,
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
			{ locator: 'page:9', kind: 'solution', text: '1. - [x] Sales market' }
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
	it('accept only chunks of the sources and never ask an exercise twice', () => {
		expect(() => validateOutline(outline(['page:3#1']), snapshot, 'standard')).not.toThrow();
		expect(() => validateOutline(outline([], ['page:7']), snapshot, 'standard')).toThrow('page:7');
		expect(() => validateOutline(outline(['page:1']), snapshot, 'standard')).toThrow('exercise');
		expect(() => validateOutline(outline(['page:3#1', 'page:3#1']), snapshot, 'standard')).toThrow(
			'more than one'
		);
	});
	it('require every exercise at comprehensive coverage', () => {
		expect(() => validateOutline(outline(['page:3#1']), snapshot, 'comprehensive')).toThrow(
			'1 of 2 exercises'
		);
		expect(() =>
			validateOutline(outline(['page:3#1', 'page:3#2']), snapshot, 'comprehensive')
		).not.toThrow();
	});
	it('ask every exercise, and one in every section, when only exercises are asked', () => {
		expect(() =>
			validateOutline(outline(['page:3#1', 'page:3#2']), snapshot, 'light', true)
		).toThrow('Basics has no exercise');
		const practice = (exercises: string[]) => ({
			title: 'Script',
			chapters: [
				{
					title: 'Partners',
					parts: [{ title: 'Partners', sections: [section('Review', 0, ['page:2'], exercises)] }]
				}
			]
		});
		expect(() => validateOutline(practice(['page:3#1']), snapshot, 'light', true)).toThrow(
			'1 of 2 exercises'
		);
		expect(() =>
			validateOutline(practice(['page:3#1', 'page:3#2']), snapshot, 'light', true)
		).not.toThrow();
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
	it('keeps the sources as they are when both are used', () => {
		expect(studyMaterial(pictured, { exercises: true, figures: true })).toEqual(pictured);
	});
	it('leaves out exercises with their solutions', () => {
		const [source] = studyMaterial(pictured, { exercises: false, figures: true });
		expect(source.chunks.map((chunk) => chunk.locator)).toEqual(['page:1', 'page:2', 'page:4']);
		expect(source.figures).toEqual(pictured[0].figures);
	});
	it('leaves out figures and their references', () => {
		const [source] = studyMaterial(pictured, { exercises: true, figures: false });
		expect(source.figures).toEqual([]);
		expect(source.chunks).toHaveLength(6);
		expect(source.chunks.at(-1)!.text).toBe('Before.\n\n\n\nThe cycle of money and goods.');
	});
});
