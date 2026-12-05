import type { AudioChapter, AudioScript, AudioSentence, AudioTurn } from '../domain';
import type { Alignment } from './elevenlabs';

const segmenter = new Intl.Segmenter(undefined, { granularity: 'sentence' });
/**
 * Endings that look like a sentence's end but belong to an abbreviation ("z. B.", "e.g.", "Dr.").
 * Short words in general are left alone: German sentences often end in "an." or "zu.".
 */
const ABBREVIATION = /(?:^|[\s.(])(?:\p{L}|Dr|Prof|Nr|bzw|ca|vgl|Mr|Mrs|Ms|vs)\.$/iu;

/** The sentences of a spoken turn, with where each starts in the text. */
export function splitSentences(text: string) {
	const ranges: { start: number; end: number }[] = [];
	let joinNext = false;
	for (const { segment, index } of segmenter.segment(text)) {
		const trimmed = segment.trim();
		if (!trimmed) continue;
		const start = index + segment.length - segment.trimStart().length;
		const end = start + trimmed.length;
		const last = ranges.at(-1);
		if (joinNext && last) last.end = end;
		else ranges.push({ start, end });
		joinNext = ABBREVIATION.test(trimmed);
	}
	return ranges.map(({ start, end }) => ({ text: text.slice(start, end), index: start }));
}

/**
 * When each sentence starts within its clip. ElevenLabs times every character of the text; when
 * its characters do not match the text, the start is estimated from the sentence's position.
 */
export function sentenceStarts(
	text: string,
	sentences: { index: number }[],
	timing: Alignment,
	clipMs: number
) {
	const exact = timing.characters === text && timing.startsMs.length === text.length;
	let last = 0;
	return sentences.map(({ index }) => {
		const at = exact ? timing.startsMs[index] : Math.round((clipMs * index) / text.length);
		last = Math.min(clipMs, Math.max(last, at));
		return last;
	});
}

/** The sentences of one voiced clip, each with the time it starts within the clip. */
export function clipSentences(text: string, timing: Alignment, clipMs: number): AudioSentence[] {
	const sentences = splitSentences(text);
	const starts = sentenceStarts(text, sentences, timing, clipMs);
	return sentences.map((sentence, s) => ({ text: sentence.text, startMs: starts[s] }));
}

/** Where a voiced turn sits in the joined file, and its character timings. */
export interface VoicedTurn {
	startMs: number;
	endMs: number;
	timing: Alignment;
}
/**
 * The script grouped by chapter and part, with the time every sentence starts in the joined
 * file. A part holds the turns from its first turn up to the next part's.
 */
export function readAlongChapters(script: AudioScript, voiced: VoicedTurn[]): AudioChapter[] {
	const firsts = script.chapters.flatMap((chapter) => chapter.parts.map((part) => part.turn));
	const turnAt = (i: number): AudioTurn => {
		const { speaker, text, pauseAfterSeconds } = script.turns[i];
		const clip = voiced[i];
		const sentences = clipSentences(text, clip.timing, clip.endMs - clip.startMs);
		return {
			speaker,
			sentences: sentences.map((sentence) => ({
				text: sentence.text,
				startMs: clip.startMs + sentence.startMs
			})),
			endMs: clip.endMs,
			pauseMs: i < script.turns.length - 1 ? Math.round((pauseAfterSeconds ?? 0) * 1000) : 0
		};
	};
	let p = 0;
	return script.chapters.map((chapter) => {
		const parts = chapter.parts.map((part) => {
			const end = firsts[++p] ?? script.turns.length;
			const turns = Array.from({ length: end - part.turn }, (_, k) => turnAt(part.turn + k));
			return { title: part.title, startMs: voiced[part.turn].startMs, turns };
		});
		return { title: chapter.title, startMs: parts[0].startMs, parts };
	});
}
