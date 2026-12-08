import { z } from 'zod';
import type { ChunkKind, SourceExercise } from '../domain';
import { checked, type Ask } from './outline';

// Extraction marks every numbered task or question as an exercise and every answer key as a
// solution. Sorting then decides, with the whole source in view, what is really an exercise:
// which set of the source it belongs to, which chunks continue it on later pages, which chunks
// solve it and which text it relies on. Study tools take exercises from here, never from kinds.

interface Chunk {
	locator: string;
	kind: ChunkKind;
	text: string;
}

const locators = z.array(z.string().max(300)).max(200);
/** What Claude returns when it sorts a source's exercises. */
export const exerciseSortSchema = z.object({
	exercises: z
		.array(
			z.object({
				set: z.string().trim().min(1).max(120),
				chapter: z.string().trim().min(1).max(200),
				label: z.string().trim().min(1).max(120),
				chunks: locators.min(1),
				solutions: locators.default([]),
				context: locators.default([])
			})
		)
		.max(5000),
	/** Chunks marked as exercises or solutions that are neither. */
	text: z.array(z.string().max(300)).max(20000).default([])
});
export type ExerciseSort = z.infer<typeof exerciseSortSchema>;

const isCandidate = (chunk: Chunk) => chunk.kind !== 'text';
const HEADING = /^#{1,6}\s+\S.*$/gm;

/** A map of the source that fits in one read: each chunk's headings and how it begins. */
export function exerciseMap(chunks: Chunk[]) {
	return chunks.map((chunk) => {
		const headings = (chunk.text.match(HEADING) ?? []).slice(0, 5).map((h) => h.slice(0, 160));
		const opening = chunk.text.replace(HEADING, ' ').replace(/\s+/g, ' ').trim();
		return {
			locator: chunk.locator,
			kind: chunk.kind,
			headings,
			opening: opening.slice(0, isCandidate(chunk) ? 300 : 120)
		};
	});
}

const SORT_TASK = `Sort the exercises of this source. exercise-map.json lists its chunks in order with their kind, headings and opening; chunks.json holds their full text. Use run_command with Python to read them instead of typing locators from memory.
Chunks of kind exercise and solution are candidates. An exercise is a task a learner solves to practise or test what the source teaches. Questions that only preview or structure the text, such as the guiding questions of a chapter, and reading instructions that rely on the layout, such as explaining all marked terms, are not exercises: list them, and solutions that belong to nothing else, under text.
Group the exercises into the sets the source arranges them in, such as the exercises at the end of each chapter, tasks for work in class or a sample exam. Name each set as the source does, in its language and without chapter numbers, so the same kind of set has the same name in every chapter.
For each exercise give its set, the source chapter it belongs to as titled there but without its number, a short label as the source numbers it, its chunks in order (the first holds the task; a task that runs over several pages continues in later chunks), the chunks of its answer key or worked solution, and the text chunks it relies on, such as a case description, data or instructions shared by several tasks. Every candidate goes into exactly one exercise or under text.`;

/**
 * Mends what a sort gets wrong and turns it into the source's exercises and chunk kinds:
 * locators the source does not have are dropped, an exercise's chunks and solutions are only
 * candidates, a chunk claimed twice keeps its first claim and an exercise left without chunks is
 * dropped. Rejects only when a candidate is in no exercise and not under text.
 */
export function settleSort(result: ExerciseSort, chunks: Chunk[]) {
	const ordinal = new Map(chunks.map((chunk, i) => [chunk.locator, i]));
	const candidates = new Set(chunks.filter(isCandidate).map((chunk) => chunk.locator));
	const inOrder = (list: string[]) =>
		[...new Set(list)].sort((a, b) => ordinal.get(a)! - ordinal.get(b)!);
	const claimed = new Set<string>();
	const claim = (list: string[]) =>
		inOrder(
			list.filter((locator) => {
				if (!candidates.has(locator) || claimed.has(locator)) return false;
				claimed.add(locator);
				return true;
			})
		);
	// Tasks claim their chunks before any solution does, so a doubled locator stays a task.
	const tasks = result.exercises
		.map((item) => ({ item, chunks: claim(item.chunks) }))
		.filter((entry) => entry.chunks.length);
	const owned = tasks.map(({ item, chunks: own }) => ({
		set: item.set,
		chapter: item.chapter,
		label: item.label,
		chunks: own,
		solutions: claim(item.solutions),
		context: item.context
	}));
	const unplaced = [...candidates].filter(
		(locator) => !claimed.has(locator) && !result.text.includes(locator)
	);
	if (unplaced.length)
		throw new Error(
			`${unplaced.length} chunks of kind exercise or solution are in no exercise and not under text: ${unplaced.slice(0, 20).join(', ')}${unplaced.length > 20 ? ', …' : ''}. Place every one of them.`
		);
	const exercises: SourceExercise[] = owned
		.map((exercise) => ({
			...exercise,
			context: inOrder(
				exercise.context.filter((locator) => ordinal.has(locator) && !claimed.has(locator))
			)
		}))
		.sort((a, b) => ordinal.get(a.chunks[0])! - ordinal.get(b.chunks[0])!);
	const kinds = new Map<string, ChunkKind>();
	for (const exercise of exercises) {
		for (const locator of exercise.chunks) kinds.set(locator, 'exercise');
		for (const locator of exercise.solutions) kinds.set(locator, 'solution');
	}
	return {
		exercises,
		chunks: chunks.map((chunk) => ({ ...chunk, kind: kinds.get(chunk.locator) ?? 'text' }))
	};
}

/**
 * Sorts a source's exercises with Claude when extraction found any, and returns them with the
 * chunks' kinds as the sort decided. Without candidates there is nothing to ask.
 */
export async function sortExercises<C extends Chunk>(
	ask: Ask,
	chunks: C[],
	writeData: (name: string, value: unknown) => Promise<void>
): Promise<{ exercises: SourceExercise[]; chunks: (C & { kind: ChunkKind })[] }> {
	if (!chunks.some(isCandidate)) return { exercises: [], chunks };
	await writeData('exercise-map.json', exerciseMap(chunks));
	await writeData(
		'chunks.json',
		chunks.map(({ locator, kind, text }) => ({ locator, kind, text }))
	);
	let settled: ReturnType<typeof settleSort> | undefined;
	await checked(
		(feedback) => ask(SORT_TASK + feedback, exerciseSortSchema),
		(result) => {
			settled = settleSort(result, chunks);
		}
	);
	const kinds = new Map(settled!.chunks.map((chunk) => [chunk.locator, chunk.kind]));
	return {
		exercises: settled!.exercises,
		chunks: chunks.map((chunk) => ({ ...chunk, kind: kinds.get(chunk.locator)! }))
	};
}
