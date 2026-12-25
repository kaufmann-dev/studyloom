import { mkdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import {
	lessonQuestions,
	lessonSections,
	mistakeNotes,
	type AudioSentence,
	type LessonInfo
} from '../domain';
import { MP3_FORMAT, joinMp3, mp3DurationMs } from './audio';
import { ClientError } from './config';
import { db } from './db';
import * as t from './db/schema';
import { speakAligned } from './elevenlabs';
import { outputDir } from './outline';
import { clipSentences } from './read-along';
import { isMissingFile, readTiming, writeAtomic, writeTiming } from './voicing';

// A lesson's speech is made clip by clip: when a clip is first asked for, or all at once by a
// voice job. Every clip is stored, so nothing is voiced, or paid for, twice.

const clipsDir = (outputId: string) => join(outputDir(outputId), 'clips');
/** Clip keys are ids this app assigned; anything else never reaches the file system. */
const SAFE_KEY = /^[A-Za-z0-9_-]{1,80}$/;
const ANSWER_KEY = /^(answer|written)-([0-9a-f-]{36})$/;
const NOTE_KEY = /^([A-Za-z0-9]+)-([a-z][a-z0-9_]{0,23})(?:-([a-z][a-z0-9_]{0,23}))?$/;
/** The silence between the notes on one answer. */
const NOTE_PAUSE_MS = 500;
const clipPath = (outputId: string, key: string) => join(clipsDir(outputId), `${key}.mp3`);
/** When each character of a clip is spoken, saved before the clip itself. */
const timingFile = (outputId: string, key: string) => join(clipsDir(outputId), `${key}.json`);
export const removeClips = (outputId: string) =>
	rm(clipsDir(outputId), { recursive: true, force: true });

/** The keys of every explanation clip of a lesson, in teaching order. */
export const beatKeys = (info: LessonInfo) =>
	lessonSections(info.lesson).flatMap((section) => section.beats.map((beat) => beat.id));

/** The clip of a note on a field (`<question>-<field>`) or on one of its options. */
const noteKey = (questionId: string, note: { fieldId: string; optionId?: string }) =>
	[questionId, note.fieldId, note.optionId].filter(Boolean).join('-');

type ClipContent = { text: string } | { parts: string[] };
/**
 * What a clip says: a beat's narration, the note on a field or option (`<question>-<field>` or
 * `<question>-<field>-<option>`), Claude's feedback on a written answer (`written-<id>`), or what
 * the tutor says about one answer (`answer-<id>`): the notes on its mistakes and the feedback on
 * its written fields, joined from their own clips. A closed answer without mistakes says nothing.
 */
async function clipContent(
	outputId: string,
	info: LessonInfo,
	key: string
): Promise<ClipContent | undefined> {
	const beat = lessonSections(info.lesson)
		.flatMap((section) => section.beats)
		.find((item) => item.id === key);
	if (beat) return { text: beat.narration };
	const answerKey = ANSWER_KEY.exec(key);
	if (answerKey) {
		const [row] = await db()
			.select()
			.from(t.answers)
			.where(and(eq(t.answers.id, answerKey[2]), eq(t.answers.outputId, outputId)));
		if (!row || row.status !== 'graded') return undefined;
		if (answerKey[1] === 'written') return { text: row.feedback };
		const question = lessonQuestions(info.lesson).find((item) => item.id === row.questionId);
		if (!question) return undefined;
		const parts = mistakeNotes(question, row.values, row.result).map((note) =>
			noteKey(question.id, note)
		);
		if (row.feedback.trim()) parts.push(`written-${row.id}`);
		return parts.length ? { parts } : undefined;
	}
	const note = NOTE_KEY.exec(key);
	if (!note) return undefined;
	const field = lessonQuestions(info.lesson)
		.find((item) => item.id === note[1])
		?.fields.find((item) => item.id === note[2]);
	if (!field || field.type === 'essay') return undefined;
	if (!note[3]) return 'why' in field ? { text: field.why } : undefined;
	if (!('options' in field)) return undefined;
	const option = field.options.find((item) => item.id === note[3]);
	return option && { text: option.why };
}

/** The stored clip, or nothing while it has not been voiced. */
export async function existingClip(outputId: string, key: string) {
	if (!SAFE_KEY.test(key)) return undefined;
	const path = clipPath(outputId, key);
	return stat(path).then(
		() => path,
		(error) => {
			if (isMissingFile(error)) return undefined;
			throw error;
		}
	);
}

const voicing = new Map<string, Promise<string>>();
/**
 * Returns a clip's file, voicing it first if it does not exist yet. Requests for the same clip
 * share one call to ElevenLabs, whether they come from the player or from a voice job. A clip of
 * several parts voices each part as its own clip, so a note said again costs nothing.
 */
export async function ensureClip(
	output: { id: string; lesson: LessonInfo | null },
	key: string,
	signal?: AbortSignal
): Promise<string> {
	const info = output.lesson;
	if (!info) throw new ClientError(404, 'This output is not a lesson.');
	const { voice } = info;
	if (!voice) throw new ClientError(409, 'This lesson has no voice. Choose one first.');
	const existing = await existingClip(output.id, key);
	if (existing) return existing;
	const content = SAFE_KEY.test(key) ? await clipContent(output.id, info, key) : undefined;
	const text = content && 'text' in content ? content.text.trim() : '';
	if (!content || ('text' in content && !text))
		throw new ClientError(404, 'There is nothing to say for this clip.');
	const id = [output.id, voice.voiceId, voice.speechModelId, key].join(':');
	let pending = voicing.get(id);
	if (!pending) {
		pending = (async () => {
			const path = clipPath(output.id, key);
			if ('parts' in content) {
				const parts: string[] = [];
				for (const part of content.parts) parts.push(await ensureClip(output, part, signal));
				signal?.throwIfAborted();
				await joinMp3(path, parts, (i) => (i < parts.length - 1 ? NOTE_PAUSE_MS : 0));
				return path;
			}
			// Clips are voiced in any order, so none is stitched to a previous request.
			const { audio, alignment } = await speakAligned({
				text,
				voiceId: voice.voiceId,
				modelId: voice.speechModelId,
				format: MP3_FORMAT,
				previousRequestIds: [],
				signal
			});
			// The voice may have been changed meanwhile, and its clips removed with it.
			const [saved] = await db()
				.select({ lesson: t.outputs.lesson })
				.from(t.outputs)
				.where(eq(t.outputs.id, output.id));
			const now = saved?.lesson?.voice;
			if (now?.voiceId !== voice.voiceId || now.speechModelId !== voice.speechModelId)
				throw new ClientError(409, 'The voice of this lesson was changed. Play it again.');
			await mkdir(clipsDir(output.id), { recursive: true, mode: 0o700 });
			// The timings come first, so every saved clip has them.
			await writeTiming(timingFile(output.id, key), alignment);
			await writeAtomic(path, audio);
			return path;
		})().finally(() => voicing.delete(id));
		voicing.set(id, pending);
	}
	return pending;
}

/**
 * The sentences of a voiced explanation with the time each starts, so the shown narration can
 * follow the voice. Other clips, and explanations not voiced yet, have none.
 */
export async function beatSentences(
	output: { id: string; lesson: LessonInfo | null },
	key: string
): Promise<AudioSentence[]> {
	const beat =
		output.lesson &&
		lessonSections(output.lesson.lesson)
			.flatMap((section) => section.beats)
			.find((item) => item.id === key);
	const path = beat && (await existingClip(output.id, key));
	if (!beat || !path) return [];
	const [timing, { size }] = await Promise.all([
		readTiming(timingFile(output.id, key)),
		stat(path)
	]);
	return clipSentences(beat.narration, timing, mp3DurationMs(size));
}
