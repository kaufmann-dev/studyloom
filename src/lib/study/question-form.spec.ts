import { describe, expect, it } from 'vitest';
import { questionEditSchema, type QuestionField } from '#lib/domain.js';
import {
	blankQuestion,
	freeId,
	kindOf,
	tidyQuestion,
	withField,
	withOption,
	withoutField,
	withoutOption
} from './question-form.js';

describe('question form', () => {
	it('starts a question with one choice placed in its text', () => {
		const question = blankQuestion();
		expect(question.body).toBe('{{f1}}');
		expect(question.fields).toMatchObject([
			{ id: 'f1', type: 'select', display: 'radio', correct: 'o1' }
		]);
		// Its options still need their text.
		expect(questionEditSchema.safeParse(question).success).toBe(false);
	});

	it('places new fields after the text and removes them with their placeholder', () => {
		let question = { ...blankQuestion(), body: 'Which is fixed?\n\n{{f1}}' };
		question = withField(question, 'number');
		expect(question.body).toBe('Which is fixed?\n\n{{f1}} {{f2}}');
		question = withField(question, 'essay');
		expect(question.body).toBe('Which is fixed?\n\n{{f1}} {{f2}}\n\n{{f3}}');
		expect(question.fields.map(kindOf)).toEqual(['choice', 'number', 'essay']);
		question = withoutField(question, 'f2');
		expect(question.body).toBe('Which is fixed?\n\n{{f1}} \n\n{{f3}}');
		expect(withField(question, 'text').fields.at(-1)?.id).toBe('f2');
		const table = { ...question, body: '| Market | Partner |\n|---|---|\n| Sales | {{f1}} |' };
		expect(withField(table, 'number').body).toBe(`${table.body}\n\n{{f2}}`);
	});

	it('adds options and moves a single choice’s answer when its option goes', () => {
		const choice = blankQuestion().fields[0] as Extract<QuestionField, { type: 'select' }>;
		const three = withOption(choice);
		expect(three.options.map((option) => option.id)).toEqual(['o1', 'o2', 'o3']);
		expect(withoutOption(three, 'o1')).toMatchObject({ correct: 'o2' });
		expect(withoutOption(three, 'o3')).toMatchObject({ correct: 'o1' });
		const multiple = { ...three, type: 'multiselect' as const, correct: ['o1', 'o3'] };
		expect(withoutOption(multiple, 'o3').correct).toEqual(['o1']);
	});

	it('names free ids and tidies accepted answers', () => {
		expect(freeId('o', ['o1', 'o3'])).toBe('o2');
		const question = withField({ body: 'Term:', fields: [], explanation: '' }, 'text');
		const typed = {
			...question,
			fields: [{ ...question.fields[0], accepted: [' NPV ', '', 'Kapitalwert'] }]
		} as typeof question;
		expect(tidyQuestion(typed).fields[0]).toMatchObject({ accepted: ['NPV', 'Kapitalwert'] });
	});
});
