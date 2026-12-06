import type { Question, QuestionField } from '../domain';
import { fill, solution } from '../quiz-export';

/**
 * Text as a search compares it: lower case, without Markdown's emphasis and code marks, with table
 * pipes and runs of white space as one space.
 */
function normalize(text: string) {
	return text
		.toLocaleLowerCase()
		.replace(/[*_`~]/g, '')
		.replace(/[\s|]+/g, ' ')
		.trim();
}

/** Whether the answer sheet lists the field's options, each marked right or not. */
const listed = (field: QuestionField) =>
	field.type === 'multiselect' || (field.type === 'select' && field.display === 'radio');

/**
 * What a search finds a question by on the answer sheet, which is what the sheet shows: its text
 * with the right answers in place, the options of its choice lists, and further accepted answers.
 */
export function searchText(question: Question): string {
	const text = fill(question, (field, body) =>
		field.type === 'toggle' || listed(field) ? '' : solution(field, body)
	);
	const more = question.fields.flatMap((field) => {
		if (field.type === 'text') return field.accepted.slice(1);
		return listed(field) && 'options' in field ? field.options.map((option) => option.text) : [];
	});
	return normalize([text, ...more].join('\n'));
}

/** The words of a search, each of which a question must contain. */
export function searchTerms(query: string): string[] {
	return normalize(query).split(' ').filter(Boolean);
}

/** Whether a question's search text holds every term, in any order; no terms match everything. */
export function matches(text: string, terms: string[]): boolean {
	return terms.every((term) => text.includes(term));
}
