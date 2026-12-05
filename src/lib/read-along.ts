import type { AudioChapter, AudioSentence, AudioTurn } from './domain';

/** Pauses shorter than this are breaths between sentences and get no marker. */
export const THINKING_PAUSE_MS = 2000;
/** Seeking may land a little before the time asked for; within this, a sentence has begun. */
const TOLERANCE_MS = 30;
/** Further into a sentence than this, going back restarts it rather than the one before. */
const RESTART_MS = 1500;

/** A stretch of the summary the transcript highlights: a sentence or a pause to think. */
export interface ReadAlongUnit {
	kind: 'sentence' | 'pause';
	startMs: number;
	chapter: number;
	part: number;
	/** The turn's number across the whole summary. */
	turn: number;
}
export interface ReadAlongTurn extends Omit<AudioTurn, 'sentences'> {
	id: number;
	sentences: (AudioSentence & { unit: number })[];
	/** The unit of the pause to think after the turn, or -1 when there is none. */
	pauseUnit: number;
}
export interface ReadAlongChapter extends Omit<AudioChapter, 'parts'> {
	parts: { title: string; startMs: number; turns: ReadAlongTurn[] }[];
}

/** The transcript with a unit number on every sentence and pause, and those units in time order. */
export function readAlongView(chapters: AudioChapter[]) {
	const units: ReadAlongUnit[] = [];
	let turnId = 0;
	const add = (unit: ReadAlongUnit) => units.push(unit) - 1;
	const view: ReadAlongChapter[] = chapters.map((chapter, c) => ({
		...chapter,
		parts: chapter.parts.map((part, p) => ({
			...part,
			turns: part.turns.map((turn) => {
				const id = turnId++;
				const sentences = turn.sentences.map((sentence) => ({
					...sentence,
					unit: add({ kind: 'sentence', startMs: sentence.startMs, chapter: c, part: p, turn: id })
				}));
				const pauseUnit =
					turn.pauseMs >= THINKING_PAUSE_MS
						? add({ kind: 'pause', startMs: turn.endMs, chapter: c, part: p, turn: id })
						: -1;
				return { ...turn, id, sentences, pauseUnit };
			})
		}))
	}));
	return { units, chapters: view };
}

/** The unit playing at a time: the last one started, or -1 before the first. */
export function unitAt(units: { startMs: number }[], ms: number) {
	let low = 0;
	let high = units.length - 1;
	let found = -1;
	while (low <= high) {
		const middle = (low + high) >> 1;
		if (units[middle].startMs <= ms + TOLERANCE_MS) {
			found = middle;
			low = middle + 1;
		} else high = middle - 1;
	}
	return found;
}

/** Where going back leads: the start of the current sentence, or of the one before near its start. */
export function previousStart(units: ReadAlongUnit[], ms: number) {
	const sentences = units.filter((unit) => unit.kind === 'sentence');
	const current = unitAt(sentences, ms);
	if (current < 0) return 0;
	if (ms - sentences[current].startMs > RESTART_MS || current === 0)
		return sentences[current].startMs;
	return sentences[current - 1].startMs;
}

/** The start of the next sentence, if there is one. */
export function nextStart(units: ReadAlongUnit[], ms: number) {
	return units.find((unit) => unit.kind === 'sentence' && unit.startMs > ms + TOLERANCE_MS)
		?.startMs;
}
