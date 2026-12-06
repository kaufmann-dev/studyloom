import { describe, expect, it } from 'vitest';
import {
	questionSchema,
	quizSchema,
	quizQuestions,
	type Question,
	type QuestionEdit
} from '../domain';
import { gradeQuestion } from './grading';
import { addQuestion, askedTheSame, regraded, removeQuestion, replaceQuestion } from './quiz-edit';

const citation = { materialId: '00000000-0000-4000-8000-000000000001', locator: 'page:1' };
const number = (id: string, correct = 25) => ({
	id,
	body: 'Value: {{value}}',
	fields: [{ id: 'value', type: 'number', correct }],
	explanation: 'Half of 50.',
	citations: [citation]
});
const quiz = quizSchema.parse({
	title: 'Costs',
	chapters: [
		{
			id: 'c01',
			title: 'Basics',
			parts: [
				{ id: 'c01p01', title: 'Basics', questions: [number('q1'), number('q2')] },
				{ id: 'c01p02', title: 'More', questions: [number('q3')] }
			]
		}
	]
});
const edit = (question: Question): QuestionEdit => ({
	body: question.body,
	fields: question.fields,
	explanation: question.explanation
});
const q1 = quizQuestions(quiz)[0];
const status = (run: () => unknown) => {
	try {
		run();
	} catch (cause) {
		return (cause as { status?: number }).status;
	}
};

describe('addQuestion', () => {
	it('appends a question with a new id and no citations to its part', () => {
		const { quiz: next, question } = addQuestion(quiz, 'c01p01', edit(q1));
		expect(next.chapters[0].parts[0].questions.map((item) => item.id)).toEqual([
			'q1',
			'q2',
			question.id
		]);
		expect(question.id).toMatch(/^c01p01x[0-9a-f]{8}$/);
		expect(question.citations).toEqual([]);
		expect(addQuestion(quiz, 'c01p01', edit(q1)).question.id).not.toBe(question.id);
	});

	it('refuses a part the quiz does not have', () => {
		expect(status(() => addQuestion(quiz, 'c09p01', edit(q1)))).toBe(404);
	});
});

describe('replaceQuestion', () => {
	it('rewrites the question and keeps its id, citations and source exercise', () => {
		const withExercise = quizSchema.parse({
			...quiz,
			chapters: [
				{
					...quiz.chapters[0],
					parts: [
						{
							...quiz.chapters[0].parts[0],
							questions: [
								{ ...q1, sourceExercise: { materialId: citation.materialId, locator: 'ex:1' } },
								quiz.chapters[0].parts[0].questions[1]
							]
						},
						quiz.chapters[0].parts[1]
					]
				}
			]
		});
		const { after } = replaceQuestion(withExercise, 'q1', {
			...edit(q1),
			body: 'Half of 50: {{value}}'
		});
		expect(after).toMatchObject({
			id: 'q1',
			body: 'Half of 50: {{value}}',
			citations: [citation],
			sourceExercise: { locator: 'ex:1' }
		});
	});

	it('refuses a question the quiz does not have', () => {
		expect(status(() => replaceQuestion(quiz, 'q9', edit(q1)))).toBe(404);
	});
});

describe('removeQuestion', () => {
	it('removes the question but never a part’s last one', () => {
		expect(quizQuestions(removeQuestion(quiz, 'q1')).map((item) => item.id)).toEqual(['q2', 'q3']);
		expect(status(() => removeQuestion(quiz, 'q3'))).toBe(409);
		expect(status(() => removeQuestion(quiz, 'q9'))).toBe(404);
	});
});

describe('askedTheSame', () => {
	const choice = questionSchema.parse({
		id: 'q4',
		body: 'Which is fixed? {{kind}}',
		fields: [
			{
				id: 'kind',
				type: 'select',
				display: 'radio',
				options: [
					{ id: 'a', text: 'Rent', why: 'Rent is fixed.' },
					{ id: 'b', text: 'Materials' }
				],
				correct: 'b'
			}
		],
		explanation: 'Rent.',
		citations: []
	});
	const changed = (change: (question: Question) => Question) =>
		askedTheSame(choice, change(structuredClone(choice)));

	it('holds when only the solution, its notes or the points change', () => {
		expect(changed((q) => ({ ...q, explanation: 'Rent is paid anyway.' }))).toBe(true);
		expect(
			changed((q) => ({
				...q,
				fields: q.fields.map((field) =>
					field.type === 'select'
						? {
								...field,
								correct: 'a',
								points: 2,
								options: field.options.map((option) => ({ ...option, why: 'Changed.' }))
							}
						: field
				)
			}))
		).toBe(true);
	});

	it('fails when the text, an option or the fields change', () => {
		expect(changed((q) => ({ ...q, body: 'Which cost is fixed? {{kind}}' }))).toBe(false);
		expect(
			changed((q) => ({
				...q,
				fields: q.fields.map((field) =>
					field.type === 'select'
						? { ...field, options: [field.options[0], { id: 'b', text: 'Wages', why: '' }] }
						: field
				)
			}))
		).toBe(false);
		expect(
			changed((q) => ({
				...q,
				body: `${q.body} {{more}}`,
				fields: [...q.fields, { id: 'more', type: 'toggle', points: 1, correct: true, why: '' }]
			}))
		).toBe(false);
	});
});

describe('regraded', () => {
	it('grades closed fields against the new solution', () => {
		const before = q1;
		const after = { ...q1, fields: [{ ...q1.fields[0], correct: 20 }] } as Question;
		const answer = { values: { value: '20' }, result: gradeQuestion(before, { value: '20' }) };
		expect(answer.result.state).toBe('incorrect');
		expect(regraded(before, after, answer)).toMatchObject({ state: 'correct', score: 1 });
	});

	const essay = (modelAnswer: string, points = 1): Question => ({
		id: 'q5',
		body: 'Explain: {{text}}',
		fields: [{ id: 'text', type: 'essay', points, modelAnswer, rubric: 'Names the cause.' }],
		explanation: '',
		citations: []
	});
	const graded = {
		values: { text: 'Because.' },
		result: {
			questionId: 'q5',
			score: 0.5,
			maxScore: 1,
			state: 'partial' as const,
			fields: [
				{
					fieldId: 'text',
					state: 'partial' as const,
					score: 0.5,
					max: 1,
					expected: 'Because.',
					feedback: 'Half.'
				}
			]
		}
	};

	it('keeps a written grade, at the new points, while the model answer and rubric stay', () => {
		expect(regraded(essay('Because.'), essay('Because.', 2), graded)).toMatchObject({
			state: 'partial',
			score: 1,
			maxScore: 2,
			fields: [{ state: 'partial', score: 1, max: 2, feedback: 'Half.' }]
		});
	});

	it('leaves a written field to be graded again when its model answer changed', () => {
		expect(regraded(essay('Because.'), essay('For this reason.'), graded).state).toBe('pending');
	});
});
