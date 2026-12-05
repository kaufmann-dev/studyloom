import { planSegments, type StudyPlan } from '../domain';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { speak, speakAligned, type Alignment, type SpeechFormat } from './elevenlabs';

/** Writes a file whole or not at all, so an interrupted job never leaves a torn file. */
export async function writeAtomic(path: string, data: string | Buffer) {
	const temporary = `${path}.${randomUUID()}.tmp`;
	await writeFile(temporary, data, { mode: 0o600 });
	await rename(temporary, path);
}
export const isMissingFile = (error: unknown) =>
	error instanceof Error && 'code' in error && error.code === 'ENOENT';

/** The script a job voices and the ElevenLabs request ID of every clip already saved. */
export interface Manifest<T> {
	script: T;
	requestIds: Record<string, string>;
}
const manifestSchema = z.object({
	script: z.unknown(),
	requestIds: z.record(z.string(), z.string())
});
export const manifestPath = (directory: string) => join(directory, 'manifest.json');
export async function readManifest<S extends z.ZodType>(
	directory: string,
	script: S
): Promise<Manifest<z.infer<S>> | undefined> {
	try {
		const manifest = manifestSchema.parse(
			JSON.parse(await readFile(manifestPath(directory), 'utf8'))
		);
		return { script: script.parse(manifest.script), requestIds: manifest.requestIds };
	} catch (error) {
		if (isMissingFile(error)) return undefined;
		throw error;
	}
}
export const writeManifest = (directory: string, manifest: Manifest<unknown>) =>
	writeAtomic(manifestPath(directory), JSON.stringify(manifest));

export interface Clip {
	/** Stable file name for the clip, unique within the job. */
	key: string;
	voiceId: string;
	text: string;
}
export interface VoicingOptions {
	modelId: string;
	format: SpeechFormat;
	signal: AbortSignal;
	progress: (done: number, total: number) => void;
	/** Also keep when each character of a clip is spoken, in parts/<key>.json. */
	aligned?: boolean;
}
const extension = (format: SpeechFormat) => (format === 'pcm_24000' ? 'pcm' : 'mp3');
export const clipPath = (directory: string, key: string, format: SpeechFormat) =>
	join(directory, 'parts', `${key}.${extension(format)}`);
export const timingPath = (directory: string, key: string) =>
	join(directory, 'parts', `${key}.json`);
const timingSchema = z.object({
	characters: z.string(),
	startsMs: z.array(z.number())
});
const NO_TIMING: Alignment = { characters: '', startsMs: [] };
/**
 * Saves a clip's character timings before the clip itself, so every saved clip has them; without
 * timings from ElevenLabs they are empty and sentence starts are estimated.
 */
export const writeTiming = (path: string, alignment: Alignment | null) =>
	writeAtomic(path, JSON.stringify(alignment ?? NO_TIMING));
/**
 * A clip's character timings; empty when ElevenLabs gave none or the clip was voiced before
 * timings were kept.
 */
export async function readTiming(path: string): Promise<Alignment> {
	try {
		return timingSchema.parse(JSON.parse(await readFile(path, 'utf8')));
	} catch (error) {
		if (isMissingFile(error)) return NO_TIMING;
		throw error;
	}
}

/**
 * Voices every clip in order into its file under parts/. Saved clips are reused, so a retry never
 * pays twice. Each request is conditioned on the last clips in the same voice, and on the next
 * clip's text when that voice speaks again straight away. Aligned clips write their timings
 * before the clip itself, so every saved clip has them.
 */
export async function voiceClips(
	directory: string,
	manifest: Manifest<unknown>,
	clips: Clip[],
	options: VoicingOptions
) {
	await mkdir(join(directory, 'parts'), { recursive: true, mode: 0o700 });
	for (const [i, clip] of clips.entries()) {
		options.signal.throwIfAborted();
		const path = clipPath(directory, clip.key, options.format);
		if (manifest.requestIds[clip.key] !== undefined) {
			const saved = await stat(path).then(
				() => true,
				(error) => {
					if (isMissingFile(error)) return false;
					throw error;
				}
			);
			if (saved) continue;
		}
		options.progress(i, clips.length);
		const previousRequestIds = clips
			.slice(0, i)
			.filter((earlier) => earlier.voiceId === clip.voiceId)
			.map((earlier) => manifest.requestIds[earlier.key])
			.filter(Boolean)
			.slice(-3);
		const next = clips[i + 1];
		const input = {
			text: clip.text,
			voiceId: clip.voiceId,
			modelId: options.modelId,
			format: options.format,
			previousRequestIds,
			nextText: next?.voiceId === clip.voiceId ? next.text : undefined,
			signal: options.signal
		};
		let result: { audio: Buffer; requestId: string };
		if (options.aligned) {
			const { alignment, ...voiced } = await speakAligned(input);
			await writeTiming(timingPath(directory, clip.key), alignment);
			result = voiced;
		} else result = await speak(input);
		await writeAtomic(path, result.audio);
		manifest.requestIds = { ...manifest.requestIds, [clip.key]: result.requestId };
		await writeManifest(directory, manifest);
	}
}

export const audioTurnKey = (index: number) => String(index).padStart(3, '0');
/** The pre-voiced clips of a study session, in playing order; segments count across the plan. */
export function studyClips(plan: StudyPlan, voiceId: string) {
	return [
		{ key: 'intro', voiceId, text: plan.intro },
		...planSegments(plan).flatMap((segment, i) => [
			{ key: studyClipKey(i, 'explanation'), voiceId, text: segment.explanation },
			{ key: studyClipKey(i, 'question'), voiceId, text: segment.question }
		])
	];
}
export const studyClipKey = (segment: number, part: 'explanation' | 'question') =>
	`${String(segment).padStart(3, '0')}-${part}`;
