import { describe, expect, it } from 'vitest';
import { questionSchema } from '#lib/domain.js';
import { matches, searchTerms, searchText } from './answer-sheet.js';

const citation = { materialId: '00000000-0000-4000-8000-000000000001', locator: 'page:1' };
const question = questionSchema.parse({
	id: 'q1',
	body: [
		'Which costs are **fixed** in the short run? {{kind}}',
		'',
		'| Cost | Fixed |',
		'| --- | --- |',
		'| Rent | {{rent}} |',
		'',
		'The net present value is {{npv}} €, the method is {{method}} and the term is {{term}}.'
	].join('\n'),
	fields: [
		{
			id: 'kind',
			type: 'select',
			display: 'radio',
			options: [
				{ id: 'a', text: 'Raw materials' },
				{ id: 'b', text: 'Rent of the factory' }
			],
			correct: 'b'
		},
		{ id: 'rent', type: 'toggle', correct: true },
		{ id: 'npv', type: 'number', correct: 1240, unit: '€' },
		{
			id: 'method',
			type: 'select',
			display: 'dropdown',
			options: [
				{ id: 'c', text: 'Discounting' },
				{ id: 'd', text: 'Compounding' }
			],
			correct: 'c'
		},
		{ id: 'term', type: 'text', accepted: ['NPV', 'Kapitalwert'] }
	],
	explanation: 'Rent is paid whatever the output.',
	citations: [citation]
});

describe('searchText', () => {
	const text = searchText(question);

	it('holds the text with its answers in place, every listed option and further answers', () => {
		expect(text).toContain('which costs are fixed in the short run?');
		expect(text).toContain('rent of the factory');
		expect(text).toContain('raw materials');
		expect(text).toContain('the net present value is 1240 €, the method is discounting');
		expect(text).toContain('the term is npv');
		expect(text).toContain('kapitalwert');
		expect(text).not.toContain('{{');
	});

	it('leaves out what the sheet does not show', () => {
		// A dropdown shows its right option only, a mark an icon, and the explanation is on request.
		expect(text).not.toContain('compounding');
		expect(text).not.toContain('marked');
		expect(text).not.toContain('whatever the output');
	});
});

describe('matches', () => {
	const text = searchText(question);
	const find = (query: string) => matches(text, searchTerms(query));

	it('ignores case and emphasis and needs every term, in any order', () => {
		expect(find('FIXED in the')).toBe(true);
		expect(find('**fixed** in')).toBe(true);
		expect(find('factory rent')).toBe(true);
		expect(find('rent marketing')).toBe(false);
	});

	it('matches everything without a search', () => {
		expect(searchTerms('   ')).toEqual([]);
		expect(find('')).toBe(true);
	});
});
