import { describe, expect, it } from 'vitest';
import type { ClaudeModel, LessonVoice, StudyOutput } from './domain';
import { optionList } from './study-tools';

const models: ClaudeModel[] = [{ modelId: 'opus', displayLabel: 'Opus', description: '' }];
const show = (output: Partial<StudyOutput> & Pick<StudyOutput, 'kind'>) =>
	optionList(
		{ modelId: 'opus', audio: null, study: null, lesson: null, options: {}, ...output },
		models
	).map(({ label, value }) => `${label}: ${value}`);
const speech = { speechModelId: 'v4', speechModelName: 'Eleven v4', characters: 0 };
const lesson = (voice: LessonVoice | null, illustrations = false) => ({
	lesson: { title: '', chapters: [], images: [] } as never,
	voice,
	illustrations
});
const bella = {
	voiceId: 'b',
	voiceName: 'Bella',
	speechModelId: 'v4',
	speechModelName: 'Eleven v4'
};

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
	it('shows where the questions come from and whether figures of the sources were used', () => {
		expect(
			show({
				kind: 'quiz',
				options: {
					coverage: 'standard',
					questionStyles: ['choice'],
					questionSource: 'new',
					sourceFigures: true
				}
			})
		).toEqual([
			'Model: Opus',
			'Questions: New questions only',
			'Coverage: Standard',
			'Question types: Multiple choice',
			'Figures from your sources: Used'
		]);
		expect(
			show({ kind: 'quiz', options: { questionSource: 'sources', sourceFigures: false } })
		).toEqual([
			'Model: Opus',
			'Questions: Only exercises from your sources',
			'Figures from your sources: Left out'
		]);
		expect(
			show({
				kind: 'lesson',
				options: { questionSource: 'both', sourceFigures: false },
				lesson: lesson(null, true)
			})
		).toEqual([
			'Model: Opus',
			'Questions: Exercises from your sources and new questions',
			'Voice: Off',
			'Figures from your sources: Left out',
			'Generated illustrations: On'
		]);
	});
	it('shows the style and every voice of audio summaries', () => {
		const audio = { ...speech, durationMs: 0, chapters: [] };
		expect(
			show({
				kind: 'audio',
				options: { coverage: 'standard' },
				audio: {
					...audio,
					style: 'dialogue',
					voices: [
						{ speaker: 'tutor', voiceId: 'b', voiceName: 'Bella' },
						{ speaker: 'learner', voiceId: 'a', voiceName: 'Adam' }
					]
				}
			})
		).toEqual([
			'Script model: Opus',
			'Coverage: Standard',
			'Style: Tutor and learner',
			'Tutor voice: Bella',
			'Learner voice: Adam',
			'Speech model: Eleven v4'
		]);
		expect(
			show({
				kind: 'audio',
				audio: {
					...audio,
					style: 'narration',
					voices: [{ speaker: 'narrator', voiceId: 'b', voiceName: 'Bella' }]
				}
			})
		).toEqual([
			'Script model: Opus',
			'Style: Narration',
			'Narrator voice: Bella',
			'Speech model: Eleven v4'
		]);
	});
	it('shows the voice of study sessions', () => {
		expect(
			show({
				kind: 'session',
				options: { coverage: 'light' },
				study: { ...speech, plan: {} as never, voiceId: 'b', voiceName: 'Bella' }
			})
		).toEqual(['Model: Opus', 'Coverage: Light', 'Voice: Bella', 'Speech model: Eleven v4']);
	});
	it('shows how a lesson is voiced and illustrated', () => {
		expect(show({ kind: 'lesson', lesson: lesson(null, true) })).toEqual([
			'Model: Opus',
			'Voice: Off',
			'Generated illustrations: On'
		]);
		expect(
			show({
				kind: 'lesson',
				options: { coverage: 'standard', questionStyles: ['embedded'] },
				lesson: lesson({ ...bella, mode: 'onDemand' })
			})
		).toEqual([
			'Model: Opus',
			'Coverage: Standard',
			'Question types: Embedded answers (dropdowns, tables, blanks)',
			'Voice: Bella · On demand',
			'Speech model: Eleven v4',
			'Generated illustrations: Off'
		]);
		expect(show({ kind: 'lesson', lesson: lesson({ ...bella, mode: 'all' }) })).toContain(
			'Voice: Bella · Everything now'
		);
	});
});
