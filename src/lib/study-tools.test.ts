import { describe, expect, it } from 'vitest';
import type { ClaudeModel, StudyOutput } from './domain';
import { optionList } from './study-tools';

const models: ClaudeModel[] = [{ modelId: 'opus', displayLabel: 'Opus', description: '' }];
const show = (output: Partial<StudyOutput> & Pick<StudyOutput, 'kind'>) =>
	optionList(
		{ modelId: 'opus', audio: null, study: null, lesson: null, options: {}, ...output },
		models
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
});
