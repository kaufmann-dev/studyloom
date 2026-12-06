import { error } from '@sveltejs/kit';
import {
	quizSchema,
	type FieldGrade,
	type FieldValue,
	type Grade,
	type Question,
	type QuestionEdit,
	type QuestionField,
	type Quiz
} from '../domain';
import { gradeQuestion, summarise } from './grading';

// A quiz is corrected by hand question by question: added to a part, rewritten, or removed.

/** The quiz with each part's questions replaced; every change is checked against the schema. */
function mapQuestions(quiz: Quiz, change: (questions: Question[], partId: string) => Question[]) {
	return quizSchema.parse({
		...quiz,
		chapters: quiz.chapters.map((chapter) => ({
			...chapter,
			parts: chapter.parts.map((part) => ({ ...part, questions: change(part.questions, part.id) }))
		}))
	});
}
const findQuestion = (quiz: Quiz, questionId: string) => {
	for (const chapter of quiz.chapters)
		for (const part of chapter.parts) {
			const question = part.questions.find((item) => item.id === questionId);
			if (question) return { part, question };
		}
	error(404, 'Question not found.');
};

/**
 * A question written by hand, at the end of its part. Its id is new, so answers and practice rounds
 * of a question deleted earlier never attach to it; it cites nothing.
 */
export function addQuestion(quiz: Quiz, partId: string, edit: QuestionEdit) {
	if (!quiz.chapters.some((chapter) => chapter.parts.some((part) => part.id === partId)))
		error(404, 'This part of the quiz was not found.');
	const question: Question = {
		id: `${partId}x${crypto.randomUUID().replaceAll('-', '').slice(0, 8)}`,
		...edit,
		citations: []
	};
	return {
		quiz: mapQuestions(quiz, (questions, id) =>
			id === partId ? [...questions, question] : questions
		),
		question
	};
}

/** The question rewritten; it keeps its id, citations and the source exercise it asks. */
export function replaceQuestion(quiz: Quiz, questionId: string, edit: QuestionEdit) {
	const { question: before } = findQuestion(quiz, questionId);
	const after: Question = { ...before, ...edit };
	return {
		quiz: mapQuestions(quiz, (questions) =>
			questions.map((question) => (question.id === questionId ? after : question))
		),
		before,
		after
	};
}

/** The quiz without the question; a part keeps at least one. */
export function removeQuestion(quiz: Quiz, questionId: string) {
	const { part } = findQuestion(quiz, questionId);
	if (part.questions.length === 1) error(409, 'A part keeps at least one question.');
	return mapQuestions(quiz, (questions) =>
		questions.filter((question) => question.id !== questionId)
	);
}

/** What a learner saw of a field and answered: everything but its solution and notes. */
function asked(field: QuestionField) {
	switch (field.type) {
		case 'select':
			return [field.id, field.type, field.display, field.options.map((o) => [o.id, o.text])];
		case 'multiselect':
			return [field.id, field.type, field.options.map((o) => [o.id, o.text])];
		case 'number':
			return [field.id, field.type, field.unit ?? ''];
		default:
			return [field.id, field.type];
	}
}
/**
 * Whether the question still asks what it asked: the same text and the same fields and options in
 * the same order. Only then do the answers given to it still answer it and can be graded again.
 */
export function askedTheSame(before: Question, after: Question) {
	const shape = (question: Question) => JSON.stringify([question.body, question.fields.map(asked)]);
	return shape(before) === shape(after);
}

/**
 * An answer graded again against the rewritten question. Closed fields follow the new solution at
 * once. A written field keeps its grade, at the field's new points, while its model answer and
 * rubric are the same; otherwise it is left pending for Claude to grade again.
 */
export function regraded(
	before: Question,
	after: Question,
	answer: { values: Record<string, FieldValue>; result: Grade }
): Grade {
	const fresh = gradeQuestion(after, answer.values);
	const fields = fresh.fields.map((grade): FieldGrade => {
		if (grade.state !== 'pending') return grade;
		const now = after.fields.find((field) => field.id === grade.fieldId);
		const then = before.fields.find((field) => field.id === grade.fieldId);
		const kept = answer.result.fields.find((field) => field.fieldId === grade.fieldId);
		if (
			now?.type !== 'essay' ||
			then?.type !== 'essay' ||
			then.modelAnswer !== now.modelAnswer ||
			then.rubric !== now.rubric ||
			!kept ||
			kept.state === 'pending'
		)
			return grade;
		const score = kept.max > 0 ? (kept.score / kept.max) * now.points : 0;
		return {
			...kept,
			score: Math.round(score * 100) / 100,
			max: now.points,
			expected: now.modelAnswer
		};
	});
	return summarise(after.id, fields);
}
