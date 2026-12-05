import { expect, it } from 'vitest';
import {
	interruptedJobs,
	misjudgedOptions,
	mistakeNotes,
	shownUnit,
	shuffleOptions,
	type FieldGrade,
	type FieldValue,
	type Job,
	type QuestionField
} from './domain';

let clock = 0;
const job = (fields: Partial<Job>): Job => ({
	id: `job-${++clock}`,
	projectId: 'p',
	materialId: null,
	kind: 'ingest',
	status: 'failed',
	progress: '',
	error: 'Failed',
	outputId: null,
	conversationId: null,
	answerId: null,
	createdAt: new Date(Date.UTC(2026, 10, 22, 10, clock)).toISOString(),
	updatedAt: '',
	...fields
});

it('lists interrupted jobs newest first, without those a later job replaced', () => {
	const replacedIngest = job({ materialId: 'm1' });
	const session = job({ kind: 'session', status: 'cancelled' });
	const failedChat = job({ kind: 'chat', conversationId: 'c1' });
	const reprocess = job({ materialId: 'm1', status: 'succeeded', error: null });
	const failedVoice = job({ kind: 'voice', outputId: 'lesson1' });
	const running = job({ kind: 'quiz', status: 'running', error: null });
	expect(
		interruptedJobs([replacedIngest, session, failedChat, reprocess, failedVoice, running])
	).toEqual([failedVoice, failedChat, session]);
});

const levels = ['normativ', 'strategisch', 'operativ', 'dispositiv'];
const dropdown = (id: string): Extract<QuestionField, { type: 'select' }> => ({
	id,
	type: 'select',
	points: 1,
	display: 'dropdown',
	options: levels.map((text, i) => ({ id: `o${i}`, text, why: '' })),
	correct: 'o0',
	why: `${id} is normativ.`
});
const texts = (field: QuestionField) =>
	field.type === 'select' || field.type === 'multiselect'
		? field.options.map((option) => option.text)
		: [];

it('orders the options of a question by its seed, the same in every row', () => {
	const typed: QuestionField = { id: 'note', type: 'text', points: 1, accepted: ['x'], why: '' };
	const question = {
		fields: [
			dropdown('a'),
			{ ...dropdown('b'), options: [...dropdown('b').options].reverse() },
			typed
		]
	};
	const shown = shuffleOptions(question, 'seed-1');
	expect(texts(shown.fields[0]).toSorted()).toEqual(levels.toSorted());
	expect(texts(shown.fields[1])).toEqual(texts(shown.fields[0]));
	expect(shown.fields[2]).toBe(typed);
	expect(shuffleOptions(question, 'seed-1')).toEqual(shown);
	expect(texts(question.fields[0])).toEqual(levels);
	const orders = new Set(
		Array.from({ length: 20 }, (_, i) =>
			texts(shuffleOptions(question, `seed-${i}`).fields[0]).join()
		)
	);
	expect(orders.size).toBeGreaterThan(5);
});

const choice = (
	id: string,
	type: 'multiselect' | 'radio',
	correct: string[]
): Extract<QuestionField, { type: 'select' | 'multiselect' }> => {
	const options = ['a', 'b', 'c', 'd'].map((option) => ({
		id: option,
		text: `Statement ${option}`,
		why: `${option.toUpperCase()} explained.`
	}));
	return type === 'multiselect'
		? { id, type, points: 1, options, correct }
		: { id, type: 'select', display: 'radio', points: 1, options, correct: correct[0], why: '' };
};

it('finds the options of a choice list that were judged wrong', () => {
	const many = choice('m', 'multiselect', ['a', 'b']);
	// A wrong tick and a right option left empty, in their written order.
	expect(misjudgedOptions(many, ['c', 'a'])).toEqual(['b', 'c']);
	expect(misjudgedOptions(many, ['a', 'b'])).toEqual([]);
	expect(misjudgedOptions(many, undefined)).toEqual(['a', 'b']);
	const one = choice('r', 'radio', ['b']);
	// The option chosen, then the right one.
	expect(misjudgedOptions(one, 'd')).toEqual(['d', 'b']);
	expect(misjudgedOptions(one, undefined)).toEqual(['b']);
	expect(misjudgedOptions(one, 'b')).toEqual([]);
	expect(misjudgedOptions(dropdown('x'), 'o2')).toEqual([]);
});

it('notes only the mistakes of an answer, in the order of the question', () => {
	const fields: QuestionField[] = [
		{ id: 'cell', type: 'toggle', points: 1, correct: true, why: 'The cell belongs marked.' },
		{ id: 'term', type: 'text', points: 1, accepted: ['Liquidity'], why: 'The term is liquidity.' },
		{ id: 'rate', type: 'number', points: 1, correct: 25, tolerance: 0, why: 'Divide by four.' },
		{ id: 'blank', type: 'number', points: 1, correct: 2, tolerance: 0, why: '' },
		{ id: 'essay', type: 'essay', points: 1, modelAnswer: 'Because.', rubric: '' },
		dropdown('row'),
		choice('many', 'multiselect', ['a', 'b']),
		choice('one', 'radio', ['b'])
	];
	const body =
		'{{one}} {{many}} | {{row}} | {{rate}} | {{term}} | {{cell}} | {{blank}} | {{essay}}';
	const grades = (states: Record<string, FieldGrade['state']>) => ({
		fields: Object.entries(states).map(([fieldId, state]) => ({
			fieldId,
			state,
			score: 0,
			max: 1,
			expected: ''
		}))
	});
	// The blank has no note to say, and the essay is Claude's to comment on.
	const wrong: Record<string, FieldValue> = { one: 'c', many: ['a', 'd'], row: 'o1', rate: '30' };
	expect(
		mistakeNotes(
			{ body, fields },
			wrong,
			grades({
				one: 'incorrect',
				many: 'partial',
				row: 'incorrect',
				rate: 'incorrect',
				term: 'correct',
				cell: 'correct',
				blank: 'incorrect',
				essay: 'pending'
			})
		)
	).toEqual([
		{ fieldId: 'one', optionId: 'c', text: 'C explained.' },
		{ fieldId: 'one', optionId: 'b', text: 'B explained.' },
		{ fieldId: 'many', optionId: 'b', text: 'B explained.' },
		{ fieldId: 'many', optionId: 'd', text: 'D explained.' },
		{ fieldId: 'row', text: 'row is normativ.' },
		{ fieldId: 'rate', text: 'Divide by four.' }
	]);
	const right: Record<string, FieldValue> = {
		one: 'b',
		many: ['b', 'a'],
		row: 'o0',
		rate: '25',
		term: 'liquidity',
		cell: true,
		blank: '2'
	};
	expect(
		mistakeNotes(
			{ body, fields },
			right,
			grades({
				one: 'correct',
				many: 'correct',
				row: 'correct',
				rate: 'correct',
				term: 'correct',
				cell: 'correct',
				blank: 'correct',
				essay: 'correct'
			})
		)
	).toEqual([]);
});

it("shows a number field's unit only where the text does not already say it", () => {
	const field: QuestionField = {
		id: 'v',
		type: 'number',
		points: 1,
		correct: 65000,
		tolerance: 0,
		unit: 'Euro',
		why: ''
	};
	expect(shownUnit('Verbindlichkeiten: {{v}} Euro', field)).toBe('');
	expect(shownUnit('Verbindlichkeiten: {{v}}\u00a0euro.', field)).toBe('');
	expect(shownUnit('Euro {{v}}', field)).toBe('');
	expect(shownUnit('Verbindlichkeiten: {{v}}', field)).toBe('Euro');
	expect(shownUnit('{{v}} Europa', field)).toBe('Euro');
	expect(shownUnit('{{v}} €', { ...field, unit: '€' })).toBe('');
	expect(shownUnit('{{v}} m', { ...field, unit: 'm' })).toBe('');
	expect(shownUnit('{{v}} mal so viel', { ...field, unit: 'm' })).toBe('m');
	expect(shownUnit('{{v}}', { ...field, unit: undefined })).toBe('');
});
