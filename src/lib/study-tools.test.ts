import { describe, expect, it } from 'vitest';
import type { ClaudeModel, StudyOutput } from './domain';
import { optionList } from './study-tools';

const models: ClaudeModel[] = [{ modelId: 'opus', displayLabel: 'Opus', description: '' }];
const base = { id: '00000000-0000-4000-8000-000000000009', title: 'Sample exam' };
const show = (output: Partial<StudyOutput> & Pick<StudyOutput, 'kind'>, outputs = [base]) =>
	optionList(
		{ modelId: 'opus', audio: null, study: null, lesson: null, options: {}, ...output },
		models,
		outputs
	).map(({ label, value }) => `${label}: ${value}`);

describe('optionList', () => {
	it('shows only the model for overviews, by id when it is no longer offered', () => {
		expect(show({ kind: 'summary' })).toEqual(['Model: Opus']);
		expect(show({ kind: 'summary', modelId: 'gone' })).toEqual(['Model: gone']);
	});
	it('shows coverage and question types of quizzes', () => {
		expect(
			show({
				kind: 'quiz',
				options: { coverage: 'comprehensive', questionStyles: ['written', 'choice', 'embedded'] }
			})
		).toEqual(['Model: Opus', 'Coverage: Comprehensive', 'Question types: All']);
		expect(
			show({
				kind: 'quiz',
				options: { coverage: 'light', questionStyles: ['choice', 'written'] }
			})
		).toContain('Question types: Multiple choice, Written answer');
		expect(show({ kind: 'quiz' })).toEqual(['Model: Opus']);
	});
	it('names the base quiz of a modeled quiz and links to it while it exists', () => {
		const options = {
			questionSource: 'modeled',
			baseQuizId: base.id,
			perBaseQuestion: 2,
			sourceFigures: true
		} as const;
		expect(show({ kind: 'quiz', options })).toEqual([
			'Model: Opus',
			'Questions: New questions modeled on a quiz',
			'Base quiz: Sample exam',
			'Per base question: 2 questions',
			'Figures from your sources: Used'
		]);
		const [, , linked] = optionList(
			{ kind: 'quiz', modelId: 'opus', audio: null, study: null, lesson: null, options },
			models,
			[base]
		);
		expect(linked.outputId).toBe(base.id);
		expect(show({ kind: 'quiz', options }, [])).toContain('Base quiz: Deleted');
	});
});
