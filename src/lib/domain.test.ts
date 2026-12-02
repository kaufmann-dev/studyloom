import { expect, it } from 'vitest';
import { interruptedJobs, shuffleOptions, type Job, type QuestionField } from './domain';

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
	attemptId: null,
	lessonAnswerId: null,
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
	options: levels.map((text, i) => ({ id: `o${i}`, text })),
	correct: 'o0'
});
const texts = (field: QuestionField) =>
	field.type === 'select' || field.type === 'multiselect'
		? field.options.map((option) => option.text)
		: [];

it('orders the options of a question by its seed, the same in every row', () => {
	const typed: QuestionField = { id: 'note', type: 'text', points: 1, accepted: ['x'] };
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
