import type { QuestionEdit, QuestionField } from '../domain';

// What the question form does to a question: answer fields and options added and removed, each
// field's placeholder kept in the text.

/** The kinds of answer field the form adds, by the name it shows. */
export const FIELD_KINDS = {
	choice: 'Choice',
	multiple: 'Multiple answers',
	dropdown: 'Dropdown',
	text: 'Text',
	number: 'Number',
	toggle: 'Mark',
	essay: 'Written answer'
} as const;
export type FieldKind = keyof typeof FIELD_KINDS;

export function kindOf(field: QuestionField): FieldKind {
	if (field.type === 'select') return field.display === 'radio' ? 'choice' : 'dropdown';
	if (field.type === 'multiselect') return 'multiple';
	return field.type;
}

/** The first of `prefix1`, `prefix2`, … that is not taken. */
export function freeId(prefix: string, taken: string[]) {
	let n = 1;
	while (taken.includes(`${prefix}${n}`)) n++;
	return `${prefix}${n}`;
}

const blankOptions = () => [
	{ id: 'o1', text: '', why: '' },
	{ id: 'o2', text: '', why: '' }
];
function newField(kind: FieldKind, id: string): QuestionField {
	switch (kind) {
		case 'choice':
		case 'dropdown':
			return {
				id,
				type: 'select',
				points: 1,
				display: kind === 'choice' ? 'radio' : 'dropdown',
				options: blankOptions(),
				correct: 'o1',
				why: ''
			};
		case 'multiple':
			return { id, type: 'multiselect', points: 1, options: blankOptions(), correct: [] };
		case 'text':
			return { id, type: 'text', points: 1, accepted: [''], why: '' };
		case 'number':
			return { id, type: 'number', points: 1, correct: 0, tolerance: 0, why: '' };
		case 'toggle':
			return { id, type: 'toggle', points: 1, correct: true, why: '' };
		case 'essay':
			return { id, type: 'essay', points: 1, modelAnswer: '', rubric: '' };
	}
}

/**
 * The question with a new answer field: lists of options and written answers start a paragraph of
 * their own at the end of the text, the others stand at the end of its last line unless that is a
 * table row, where it would be a cell the table drops.
 */
export function withField(edit: QuestionEdit, kind: FieldKind): QuestionEdit {
	const field = newField(
		kind,
		freeId(
			'f',
			edit.fields.map((item) => item.id)
		)
	);
	const placeholder = `{{${field.id}}}`;
	const body = edit.body.trimEnd();
	const block =
		kind === 'choice' ||
		kind === 'multiple' ||
		kind === 'essay' ||
		body.split('\n').at(-1)!.trimStart().startsWith('|');
	return {
		...edit,
		body: !body ? placeholder : `${body}${block ? '\n\n' : ' '}${placeholder}`,
		fields: [...edit.fields, field]
	};
}

/** The question without the field, and without its placeholder in the text. */
export function withoutField(edit: QuestionEdit, id: string): QuestionEdit {
	return {
		...edit,
		body: edit.body.replaceAll(`{{${id}}}`, ''),
		fields: edit.fields.filter((field) => field.id !== id)
	};
}

type Choice = Extract<QuestionField, { options: unknown }>;
/** The choice with one more, empty option. */
export function withOption<F extends Choice>(field: F): F {
	const id = freeId(
		'o',
		field.options.map((option) => option.id)
	);
	return { ...field, options: [...field.options, { id, text: '', why: '' }] };
}
/** The choice without the option; a single choice whose right option it was takes the first left. */
export function withoutOption<F extends Choice>(field: F, optionId: string): F {
	const options = field.options.filter((option) => option.id !== optionId);
	if (field.type === 'multiselect')
		return { ...field, options, correct: field.correct.filter((id) => id !== optionId) };
	return {
		...field,
		options,
		correct: field.correct === optionId ? (options[0]?.id ?? '') : field.correct
	};
}

/** A question to fill in: one choice between two options. */
export const blankQuestion = (): QuestionEdit =>
	withField({ body: '', fields: [], explanation: '' }, 'choice');

/** The question as saved: accepted answers trimmed, empty lines left out. */
export function tidyQuestion(edit: QuestionEdit): QuestionEdit {
	return {
		...edit,
		fields: edit.fields.map((field) =>
			field.type === 'text'
				? { ...field, accepted: field.accepted.map((text) => text.trim()).filter(Boolean) }
				: field
		)
	};
}
