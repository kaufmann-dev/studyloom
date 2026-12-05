import { describe, expect, it } from 'vitest';
import type { AudioScript } from '../domain';
import { clipSentences, readAlongChapters, sentenceStarts, splitSentences } from './read-along';

const texts = (text: string) => splitSentences(text).map((sentence) => sentence.text);

describe('Splitting turns into sentences', () => {
	it('splits at sentence ends and keeps where each sentence starts', () => {
		const text = 'Das kommt darauf an.  Genau! Warum? Weiter geht es.';
		expect(splitSentences(text)).toEqual([
			{ text: 'Das kommt darauf an.', index: 0 },
			{ text: 'Genau!', index: 22 },
			{ text: 'Warum?', index: 29 },
			{ text: 'Weiter geht es.', index: 36 }
		]);
	});
	it('keeps abbreviations and decimals inside their sentence', () => {
		expect(texts('Das ist z. B. ein Test. Und hier geht es weiter.')).toEqual([
			'Das ist z. B. ein Test.',
			'Und hier geht es weiter.'
		]);
		expect(texts('Dr. Smith said 3.5 is fine. That is, e.g. this one.')).toEqual([
			'Dr. Smith said 3.5 is fine.',
			'That is, e.g. this one.'
		]);
	});
	it('keeps a turn without a sentence end whole', () => {
		expect(texts('  just one thought  ')).toEqual(['just one thought']);
	});
});

describe('Timing sentences', () => {
	const text = 'One two. Three.';
	const sentences = splitSentences(text);
	it("uses the time ElevenLabs gives each sentence's first character", () => {
		const startsMs = [...text].map((_, i) => 100 + i * 50);
		expect(sentenceStarts(text, sentences, { characters: text, startsMs }, 2000)).toEqual([
			100,
			100 + 9 * 50
		]);
	});
	it('estimates from the position when the timings do not match the text', () => {
		const none = { characters: '', startsMs: [] };
		expect(sentenceStarts(text, sentences, none, 1500)).toEqual([0, 900]);
	});
	it('keeps the starts in order and within the clip', () => {
		const startsMs = [...text].map((_, i) => (i === 9 ? 5000 : 0));
		expect(sentenceStarts(text, sentences, { characters: text, startsMs }, 1200)).toEqual([
			0, 1200
		]);
	});
	it("gives a clip's sentences with their starts, timed or estimated", () => {
		const startsMs = [...text].map((_, i) => 100 + i * 50);
		expect(clipSentences(text, { characters: text, startsMs }, 2000)).toEqual([
			{ text: 'One two.', startMs: 100 },
			{ text: 'Three.', startMs: 550 }
		]);
		expect(clipSentences(text, { characters: '', startsMs: [] }, 1500)).toEqual([
			{ text: 'One two.', startMs: 0 },
			{ text: 'Three.', startMs: 900 }
		]);
	});
});

describe('Read-along chapters', () => {
	const script: AudioScript = {
		title: 'T',
		turns: [
			{ speaker: 'tutor', text: 'Hello. Let us start.' },
			{ speaker: 'learner', text: 'Why?', pauseAfterSeconds: 4 },
			{ speaker: 'tutor', text: 'Because.' },
			{ speaker: 'tutor', text: 'The end.', pauseAfterSeconds: 2 }
		],
		citations: [],
		chapters: [
			{
				title: 'One',
				parts: [
					{ title: 'A', turn: 0 },
					{ title: 'B', turn: 2 }
				]
			},
			{ title: 'Two', parts: [{ title: 'Two', turn: 3 }] }
		]
	};
	const none = { characters: '', startsMs: [] };
	const voiced = [
		{ startMs: 0, endMs: 2000, timing: none },
		{ startMs: 2250, endMs: 3000, timing: none },
		{ startMs: 7000, endMs: 8000, timing: none },
		{ startMs: 8000, endMs: 9000, timing: none }
	];
	it('groups turns by part and times every sentence in the joined file', () => {
		const chapters = readAlongChapters(script, voiced);
		expect(chapters.map((c) => [c.title, c.startMs, c.parts.map((p) => p.startMs)])).toEqual([
			['One', 0, [0, 7000]],
			['Two', 8000, [8000]]
		]);
		expect(chapters[0].parts[0].turns).toEqual([
			{
				speaker: 'tutor',
				sentences: [
					{ text: 'Hello.', startMs: 0 },
					{ text: 'Let us start.', startMs: 700 }
				],
				endMs: 2000,
				pauseMs: 0
			},
			{
				speaker: 'learner',
				sentences: [{ text: 'Why?', startMs: 2250 }],
				endMs: 3000,
				pauseMs: 4000
			}
		]);
		// The last turn's pause is never voiced.
		expect(chapters[1].parts[0].turns[0].pauseMs).toBe(0);
	});
});
