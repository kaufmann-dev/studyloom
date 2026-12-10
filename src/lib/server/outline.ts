import { copyFile, mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import {
	COVERAGE_BRIEFS,
	QUESTION_STYLES,
	idSchema,
	questionDraftSchema,
	questionProblems,
	questionStyle,
	type Coverage,
	type OutputImage,
	type Question,
	type QuestionStyle,
	type Snapshot,
	type SourceExercise
} from '../domain';
import { supportedCitations } from './citations';
import { ClaudeRunFailed } from './claude';
import { dataDir, safeError } from './config';
import { scopedFile } from './storage';
import { isMissingFile, writeAtomic } from './voicing';

// Study tools grow with their sources and can be far larger than one model answer, so they are
// made in stages: an outline of chapters, parts and sections, then one call per batch of
// sections. Each finished stage is saved in a plan outside the job workspace, so a retried job
// continues where it stopped and pays for nothing twice.

/** Everything an output keeps on disk: its plan while it is made, then its images and clips. */
export const outputDir = (id: string) => join(dataDir(), 'outputs', idSchema.parse(id));
export const outputImagePath = (id: string, imageId: string) =>
	join(outputDir(id), 'images', imageId);
export const removeOutputFiles = (id: string) =>
	rm(outputDir(id), { recursive: true, force: true });

/** One chunk of one source. */
export const sourceRef = z.object({ materialId: idSchema, locator: z.string().min(1).max(300) });
export type SourceRef = z.infer<typeof sourceRef>;
export const sectionOutlineSchema = z.object({
	title: z.string().min(1).max(200),
	/** The chunks this section teaches from. */
	locators: z.array(sourceRef).min(1).max(600),
	/** The source exercises asked in this section. */
	exercises: z.array(sourceRef).max(600).default([]),
	/** In a quiz modeled on another: the question of the base quiz this section mirrors. */
	baseQuestion: z.string().max(80).optional()
});
export type SectionOutline = z.infer<typeof sectionOutlineSchema>;
/**
 * Chapters, each divided into parts, each a run of sections. Its size follows the sources and
 * the coverage, so the limits only reject garbage.
 */
export const outlineSchema = z.object({
	title: z.string().min(1).max(200),
	chapters: z
		.array(
			z.object({
				title: z.string().min(1).max(200),
				parts: z
					.array(
						z.object({
							title: z.string().min(1).max(200),
							sections: z.array(sectionOutlineSchema).min(1).max(200)
						})
					)
					.min(1)
					.max(20)
			})
		)
		.min(1)
		.max(200)
});
export type Outline = z.infer<typeof outlineSchema>;
export type OutlineChapter = Outline['chapters'][number];
export type OutlinePart = OutlineChapter['parts'][number];

/** Every section of an outline, in order. */
export const outlineSections = (outline: Outline) =>
	outline.chapters.flatMap((chapter) => chapter.parts.flatMap((part) => part.sections));
/** Questions a section asks of its own, beyond the source exercises assigned to it. */
export const QUESTIONS_PER_SECTION: Record<Coverage, number> = {
	light: 1,
	standard: 2,
	comprehensive: 3
};

const key = (ref: SourceRef) => `${ref.materialId} ${ref.locator}`;
/** The exercises the selected sources contain, each named by its first chunk. */
export const sourceExercises = (snapshot: Snapshot) =>
	snapshot.flatMap((source) =>
		source.exercises.map((exercise) => ({ materialId: source.id, locator: exercise.chunks[0] }))
	);
/** Each exercise by the key of every chunk of it and of its solution. */
function exercisesByChunk(snapshot: Snapshot) {
	const owners = new Map<string, { ref: SourceRef; exercise: SourceExercise }>();
	for (const source of snapshot)
		for (const exercise of source.exercises) {
			const ref = { materialId: source.id, locator: exercise.chunks[0] };
			for (const locator of [...exercise.chunks, ...exercise.solutions])
				owners.set(key({ materialId: source.id, locator }), { ref, exercise });
		}
	return owners;
}
/**
 * The sources as a quiz or lesson may use them: without exercises and their solutions, or with
 * only the exercises of the chosen sets, and without figures when the learner left them out.
 */
export function studyMaterial(
	snapshot: Snapshot,
	use: { exercises: boolean; sets: string[]; figures: boolean }
): Snapshot {
	return snapshot.map((source) => {
		const exercises = use.exercises
			? source.exercises.filter((exercise) => use.sets.includes(exercise.set))
			: [];
		const kept = new Set(
			exercises.flatMap((exercise) => [...exercise.chunks, ...exercise.solutions])
		);
		return {
			...source,
			chunks: source.chunks
				.filter((chunk) => chunk.kind === 'text' || kept.has(chunk.locator))
				.map((chunk) =>
					use.figures ? chunk : { ...chunk, text: chunk.text.replace(ASSET_IMAGE, '') }
				),
			exercises,
			figures: use.figures ? source.figures : []
		};
	});
}

/**
 * Mends what an outline gets wrong about the sources' chunks, so it need not be written again:
 * chunks the sources do not have are dropped; an exercise named by a later chunk or a solution of
 * it is named by its first chunk, anything else assigned as an exercise is dropped, and an
 * exercise assigned twice keeps its first section. At comprehensive coverage, where every
 * exercise is asked, one left out joins the section that names the nearest chunk before it in
 * its source, or else after it. Rejects only a section left without chunks.
 */
export function repairOutline(outline: Outline, snapshot: Snapshot, coverage: Coverage) {
	const known = new Set(
		snapshot.flatMap((source) =>
			source.chunks.map((chunk) => key({ materialId: source.id, locator: chunk.locator }))
		)
	);
	const owners = exercisesByChunk(snapshot);
	const assigned = new Set<string>();
	for (const section of outlineSections(outline)) {
		section.locators = section.locators.filter((ref) => known.has(key(ref)));
		if (!section.locators.length)
			throw new Error(`The section ${section.title} names no chunk of sources.json.`);
		section.exercises = section.exercises.flatMap((named) => {
			const ref = owners.get(key(named))?.ref;
			if (!ref || assigned.has(key(ref))) return [];
			assigned.add(key(ref));
			return [ref];
		});
	}
	if (coverage !== 'comprehensive') return;
	const owner = new Map<string, SectionOutline>();
	for (const section of outlineSections(outline))
		for (const ref of [...section.locators, ...section.exercises])
			if (!owner.has(key(ref))) owner.set(key(ref), section);
	for (const ref of sourceExercises(snapshot).filter((item) => !assigned.has(key(item)))) {
		const chunks = snapshot.find((source) => source.id === ref.materialId)!.chunks;
		const at = chunks.findIndex((chunk) => chunk.locator === ref.locator);
		const section = [...chunks.slice(0, at).reverse(), ...chunks.slice(at + 1)]
			.map((chunk) => owner.get(key({ materialId: ref.materialId, locator: chunk.locator })))
			.find(Boolean);
		if (!section)
			throw new Error(
				`No section teaches from the source of ${ref.locator}. Assign every exercise to a section.`
			);
		section.exercises.push(ref);
		owner.set(key(ref), section);
	}
}

/**
 * The outline of a quiz that asks the sources' exercises and nothing else, built from how they
 * were sorted: a chapter for each run of exercises of one source chapter, within it a part for
 * each set, and a section for each exercise that names its chunks, solutions and context.
 */
export function exerciseOutline(snapshot: Snapshot): Outline {
	const chapters: Outline['chapters'] = [];
	for (const source of snapshot) {
		const ref = (locator: string) => ({ materialId: source.id, locator });
		for (const exercise of source.exercises) {
			let chapter = chapters.at(-1);
			if (chapter?.title !== exercise.chapter) {
				chapter = { title: exercise.chapter, parts: [] };
				chapters.push(chapter);
			}
			let part = chapter.parts.find((item) => item.title === exercise.set);
			if (!part) {
				part = { title: exercise.set, sections: [] };
				chapter.parts.push(part);
			}
			part.sections.push({
				title: exercise.label,
				locators: [...exercise.chunks, ...exercise.solutions, ...exercise.context].map(ref),
				exercises: [ref(exercise.chunks[0])]
			});
		}
	}
	if (!chapters.length) throw new Error('The selected sources contain no exercises.');
	const names = snapshot.filter((source) => source.exercises.length).map((source) => source.name);
	const sets = [...new Set(snapshot.flatMap((source) => source.exercises.map((e) => e.set)))];
	return outlineSchema.parse({
		title: `${names.join(', ')}: ${sets.join(', ')}`.slice(0, 200),
		chapters
	});
}

/** A result of Claude's that does not fit the schema it was asked for. */
export class InvalidResult extends Error {}
/**
 * Asks Claude for a result validated against a schema; throws InvalidResult when the result does
 * not fit it.
 */
export type Ask = <S extends z.ZodType>(task: string, schema: S) => Promise<z.infer<S>>;

/** How often one call is made before its job stops: once, and twice more when it fails. */
const ATTEMPTS = 3;
/**
 * Runs a model call and its check, and makes the call again while it fails in a way another try
 * can fix: a result that fails the check or does not fit its schema goes back with the reason,
 * and a run that ended without a result is made again. Any other error, such as a usage limit or
 * a cancellation, ends the run at once.
 */
export async function checked<T>(
	produce: (feedback: string) => Promise<T>,
	check: (value: T) => void
) {
	const rejected = (cause: unknown) =>
		` Your previous result was rejected: ${safeError(cause)} Return a corrected result.`;
	let feedback = '';
	for (let attempt = 1; ; attempt++) {
		const last = attempt === ATTEMPTS;
		let value: T;
		try {
			value = await produce(feedback);
		} catch (cause) {
			if (last || !(cause instanceof InvalidResult || cause instanceof ClaudeRunFailed))
				throw cause;
			if (cause instanceof InvalidResult) feedback = rejected(cause);
			continue;
		}
		try {
			check(value);
			return value;
		} catch (cause) {
			if (last) throw cause;
			feedback = rejected(cause);
		}
	}
}

/**
 * Has Claude divide the sources into chapters, parts and sections for understanding. No size is
 * given: the coverage decides what the sections hold, and so how many there are.
 */
export function planOutline(
	ask: Ask,
	snapshot: Snapshot,
	options: { purpose: string; coverage: Coverage }
) {
	const exercises = sourceExercises(snapshot).length;
	const task = `Outline ${options.purpose} over all selected sources.json, for a learner who wants to understand the content well enough to pass an exam on it. ${COVERAGE_BRIEFS[options.coverage]}
Chapters: teach the subject matter, not how the sources are packaged. Material about the sources or about how to study them, such as contents, reading guides, study plans, study tips and checklists, gets no section, and an overview, summary, cheat sheet or question catalogue that repeats what other selected sources teach gets no chapter of its own: its points go into the sections that teach their topic. When the sources are divided into chapters, as a lecture script or a series of lecture files usually is, make one chapter per source chapter, in their order and with their titles, so the learner can match them to the lectures. When the sources have no usable chapters, group the content into chapters by topic yourself.
Sections: within a chapter, divide the content for understanding, not along the sources' subchapters. Each section is one idea or a few closely linked ideas that can be taught in a few minutes, and the sections are ordered so that each builds only on earlier ones. Split long passages into several sections and merge passages that only make sense together. The coverage decides what the sections include and how deep they go, and so how many there are.
Parts: a chapter with far more sections than a typical chapter of this outline (more than about twice as many) is divided into parts of about typical size, each a stretch that makes sense on its own, with its own title. Every other chapter has exactly one part, titled like the chapter.
For every section list the chunks it teaches from as materialId and locator pairs (chunks of kind text and solution; a chunk may serve several sections). ${
		exercises
			? `The sources hold ${exercises} exercises, listed under exercises in sources.json; each is named by its first chunk, and its other chunks, solutions and context belong to it. ${
					options.coverage === 'comprehensive'
						? 'Assign every one of them to exactly one section'
						: 'Assign the most instructive ones, each to exactly one section'
				}, as materialId and the locator of its first chunk: the section that teaches the last of what the exercise asks, so that nothing it needs comes later, or a closing review section of its chapter when it spans the chapter.`
			: 'Leave exercises empty: the sources hold no exercises.'
	} Titles are plain words in ordinary capitalisation in the language of the sources, without the sources' numbering, since the app numbers chapters itself, and never file names. Use run_command with Python to list locators, kinds and exercises from sources.json instead of typing them from memory.`;
	return checked(
		(feedback) => ask(task + feedback, outlineSchema),
		(outline) => repairOutline(outline, snapshot, options.coverage)
	);
}

/**
 * At most this many sections, and this many assigned exercises, are written in one call. That
 * keeps each call well inside its time limit, makes a rejected result cheap to write again and
 * loses little when a call is interrupted; a section with more exercises is written on its own.
 */
const BATCH_SECTIONS = 6;
const BATCH_EXERCISES = 12;
/** A run of consecutive sections of one part, written in one call. */
export interface SectionBatch {
	chapter: number;
	part: number;
	sections: {
		/** Its index within the chapter, across the chapter's parts. */
		index: number;
		/** Its number across the whole outline, from one. */
		number: number;
		section: SectionOutline;
	}[];
}
/** The calls an outline is written in, in order; a batch never crosses the end of a part. */
export function sectionBatches(outline: Outline): SectionBatch[] {
	const batches: SectionBatch[] = [];
	let number = 0;
	for (const [c, chapter] of outline.chapters.entries()) {
		let index = 0;
		for (const [p, part] of chapter.parts.entries()) {
			let batch: SectionBatch | undefined;
			let exercises = 0;
			for (const section of part.sections) {
				const full =
					batch &&
					(batch.sections.length >= BATCH_SECTIONS ||
						exercises + section.exercises.length > BATCH_EXERCISES);
				if (!batch || full) {
					batch = { chapter: c, part: p, sections: [] };
					batches.push(batch);
					exercises = 0;
				}
				batch.sections.push({ index: index++, number: ++number, section });
				exercises += section.exercises.length;
			}
		}
	}
	return batches;
}
/** How many sections the first `count` batches hold: the saved work of a plan. */
export const sectionsIn = (batches: SectionBatch[], count: number) =>
	batches.slice(0, count).reduce((sum, batch) => sum + batch.sections.length, 0);

export const planPath = (id: string) => join(outputDir(id), 'plan.json');
/** The stages of a job that are already paid for. `batches` holds finished batches in order. */
export interface Plan<T> {
	outline?: Outline;
	batches: T[];
}
export async function readPlan<S extends z.ZodType>(
	id: string,
	batch: S
): Promise<Plan<z.infer<S>>> {
	try {
		return z
			.object({ outline: outlineSchema.optional(), batches: z.array(batch) })
			.parse(JSON.parse(await readFile(planPath(id), 'utf8')));
	} catch (error) {
		if (isMissingFile(error)) return { batches: [] };
		throw error;
	}
}
export async function writePlan(id: string, plan: Plan<unknown>) {
	await mkdir(outputDir(id), { recursive: true, mode: 0o700 });
	await writeAtomic(planPath(id), JSON.stringify(plan));
}
export const removePlan = (id: string) => rm(planPath(id), { force: true });

/** What a staged job needs to write its outline and batches. */
export interface StagedRun {
	jobId: string;
	signal: AbortSignal;
	progress: (text: string) => void;
	ask: Ask;
	/** Puts a JSON file into the job workspace for Claude to read. */
	writeData: (name: string, value: unknown) => Promise<void>;
}
/**
 * Outlines the sources unless the plan already holds an outline, then has Claude write every
 * batch that is still missing. The plan is saved after each stage, so a retry pays for nothing
 * twice. Each call reads part.json: its sections, where they stand in their chapter and the text
 * of every chunk they name, plus what `partData` adds. A batch is saved only once `complete` has
 * added what it left out. A study tool that brings its own `outline`, such as one of the sources'
 * exercises alone, skips Claude's outline.
 */
export async function writeOutlined<S extends z.ZodType>(
	run: StagedRun,
	snapshot: Snapshot,
	options: {
		purpose: string;
		coverage: Coverage;
		/** Builds the outline in place of Claude's outline call. */
		outline?: () => Outline | Promise<Outline>;
		/** Further data a batch's part.json holds. */
		partData?: (batch: SectionBatch, outline: Outline) => Record<string, unknown>;
		schema: S;
		task: (batch: SectionBatch, position: { first: boolean; last: boolean }) => string;
		check: (value: z.infer<S>, batch: SectionBatch) => void;
		/** Adds what a checked batch left out, such as assigned exercises, in further calls. */
		complete?: (value: z.infer<S>, batch: SectionBatch) => Promise<z.infer<S>>;
	}
): Promise<{ outline: Outline; batches: SectionBatch[]; written: z.infer<S>[] }> {
	const plan = await readPlan(run.jobId, options.schema);
	if (!plan.outline) {
		if (options.outline) plan.outline = await options.outline();
		else {
			run.progress('Outlining');
			plan.outline = await planOutline(run.ask, snapshot, options);
		}
		await writePlan(run.jobId, plan);
	}
	const { outline } = plan;
	const batches = sectionBatches(outline);
	const total = outlineSections(outline).length;
	for (const [i, batch] of batches.entries()) {
		if (plan.batches[i]) continue;
		run.signal.throwIfAborted();
		const first = batch.sections[0].number;
		run.progress(`Writing sections ${first} to ${first + batch.sections.length - 1} of ${total}`);
		await run.writeData('part.json', {
			...batchData(outline, batch, snapshot),
			...options.partData?.(batch, outline)
		});
		const value = await checked(
			(feedback) =>
				run.ask(
					options.task(batch, { first: i === 0, last: i === batches.length - 1 }) + feedback,
					options.schema
				),
			(value) => options.check(value, batch)
		);
		plan.batches[i] = options.complete ? await options.complete(value, batch) : value;
		await writePlan(run.jobId, plan);
	}
	return { outline, batches, written: plan.batches };
}
/**
 * What Claude reads about one batch: its sections, where they stand, and the text of every chunk
 * they name, of their exercises and of the exercises' solutions and context, each once.
 */
export function batchData(outline: Outline, batch: SectionBatch, snapshot: Snapshot) {
	const chapter = outline.chapters[batch.chapter];
	const titles = chapter.parts.flatMap((part) => part.sections.map((section) => section.title));
	const first = batch.sections[0].index;
	const end = first + batch.sections.length;
	const owners = exercisesByChunk(snapshot);
	const named = new Set<string>();
	const name = (materialId: string, locators: string[]) =>
		locators.forEach((locator) => named.add(key({ materialId, locator })));
	const sections = batch.sections.map(({ index, section }) => {
		section.locators.forEach((ref) => named.add(key(ref)));
		return {
			number: index + 1,
			...section,
			exercises: section.exercises.map((ref) => {
				const exercise = owners.get(key(ref))?.exercise;
				if (!exercise) return ref;
				const { label, chunks, solutions, context } = exercise;
				name(ref.materialId, [...chunks, ...solutions, ...context]);
				return { ...ref, label, chunks, solutions, context };
			})
		};
	});
	return {
		chapters: outline.chapters.map((item) => item.title),
		chapter: {
			number: batch.chapter + 1,
			of: outline.chapters.length,
			title: chapter.title,
			sections: titles.length
		},
		part:
			chapter.parts.length > 1
				? {
						number: batch.part + 1,
						of: chapter.parts.length,
						title: chapter.parts[batch.part].title
					}
				: null,
		sectionsBefore: titles.slice(0, first),
		sections,
		sectionsAfter: titles.slice(end),
		chunks: snapshot.flatMap((source) =>
			source.chunks
				.filter((chunk) => named.has(key({ materialId: source.id, locator: chunk.locator })))
				.map((chunk) => ({ materialId: source.id, ...chunk }))
		)
	};
}
/** How a task tells Claude where the text of a batch is. */
export const PART_TEXT =
	'The chunks of part.json hold the full text of every chunk its sections and exercises name: read part.json whole, in parts if it is long, and turn to sources.json only for what it does not hold.';
/** How text that a voice reads aloud is written, in every prompt that writes it. */
export const SPOKEN_STYLE =
	'Spoken text must be understood on first hearing: one idea per sentence, most sentences under twenty words, verbs rather than abstract nouns, everyday words. Keep the technical terms of the sources and explain each in plain words where it first appears.';

/** What the written batches of one part hold, in order. */
export const partBatches = <T>(batches: SectionBatch[], written: T[], c: number, p: number) =>
	written.filter((_, i) => batches[i].chapter === c && batches[i].part === p);

/** What a question's explanation holds, for every job that writes one. */
const EXPLANATION_RULE =
	'explanation: a worked solution in Markdown (tables and LaTeX math in $…$ are rendered), shown only when the learner asks for it, whether or not they answered. It leads someone who did not know the answer to every right answer step by step, from the data of the question and what the sources teach: each calculation with its intermediate results, and each statement, option, row or blank with the reason it is right or wrong, so that the learner could solve a similar question on their own afterwards. Explain in your own words rather than restating an answer key; it may build on the whys. Options appear without letters and in an order drawn anew for each learner, so name each option by what it says, never by a letter, id or position, even where the solution in the sources does.';

/**
 * How assigned source exercises become questions: as they stand (`whole`, quizzes), or in a lesson,
 * which teaches step by step, whole only when they can be answered as one step and otherwise led
 * through in several short questions where every exercise must be asked (`steps`), or else left
 * for questions of Claude's own on what they practise (`fitting`).
 */
export type ExerciseUse = 'whole' | 'steps' | 'fitting';
const EXERCISE_RULES: Record<ExerciseUse, string> = {
	whole:
		"turn each one into at least one question that asks what the exercise asks, in the exercise's own format whatever the styles above, and set sourceExercise to its materialId and locator.",
	steps:
		'turn each into questions a learner can follow step by step, and set sourceExercise on each to its materialId and locator. Ask an exercise as it stands only when it can be taken in and answered as one step; lead through a longer one in several short questions in its order, each asking one task or step with only the data it needs, so that together they ask everything the exercise asks.',
	fitting:
		'ask one as it stands, with sourceExercise set to its materialId and locator, only when it can be taken in and answered as one step. Do not ask a longer one: write your own short questions on what it practises instead, without sourceExercise.'
};

/** How questions are written, for every job that generates them. */
export function questionRules(
	styles: QuestionStyle[],
	hasFigures: boolean,
	exercises: ExerciseUse
) {
	return `Each question: body is Markdown that holds every answer field as a {{id}} placeholder exactly once, inside a sentence, in a list or in the cells of a table, never inside code or a formula. fields describes each placeholder by type: select (one option; display "radio" for a stand-alone choice, "dropdown" inside text or a table), multiselect (any number of options as checkboxes; correct lists every right option and may be empty), toggle (a table cell to mark or leave empty), text (a word or short phrase; accepted lists every answer that counts), number (correct as a plain number, tolerance for rounding, unit if any, which is shown after the field, so the body does not write it again), essay (free text with modelAnswer and rubric). Build matching and classification as a table with one dropdown per row, yes/no decisions as a table with a dropdown or toggle per cell, several true/false statements as one dropdown per statement, calculations as number fields. Options of a radio select or multiselect may use inline Markdown and $…$ math; dropdown options are plain text, without Markdown or LaTeX. Options are shown in random order: no text names an option by its letter or position, even where the source's solution does, and no option refers to others, such as "all of the above". Field and option ids are short lowercase words. why: a note on one decision the learner can get wrong, shown, and in a lesson read aloud, only when they get that decision wrong. Every option of a radio select or multiselect has a why, and so does every dropdown, toggle, text and number field; leave the other whys empty. A why teaches the point itself: one or two sentences of plain text in the language of the sources, without Markdown, LaTeX, symbols or option letters, that state in your own words what is actually true about the matter the option, statement, row or blank is about, and why. It is read beside the options and in a lesson heard by a learner who may not be looking at the screen, so it must make complete sense to someone who knows neither the question nor the options: it names the matter itself rather than pointing at it, and it does not open with a judgement of the answer, which the screen and the tutor already give. It never mentions the sources, the question or the options. ${EXPLANATION_RULE} Every question cites its evidence in citations only, never in its text.
Most questions you write yourself make the learner think, such as applying an idea to a case, explaining why, comparing, or spotting a misconception; a few ask for a key term or fact directly. Their wrong options are mistakes a learner could plausibly make, yet clearly wrong according to the sources. A question about a case or example states the figures and details it needs, so it checks whether the learner can apply what was taught, not whether they remember an example's data. The questions you write yourself use only these styles: ${styles.map((style) => `${style} (${STYLE_RULES[style]})`).join('; ')}.
Assigned exercises (the exercises of the sections in part.json, each with its chunks, solutions and the context it relies on): ${EXERCISE_RULES[exercises]} Questions stand on their own without the source pages: include the context an exercise relies on, and rewrite an exercise that relies on how the pages look, such as marked words, headings, or page and figure numbers, to practise the same thing on the content itself. Take the answer from the exercise's solutions (marked options are "- [x]", marked table cells "X"). If it has none, work it out from the content and say so in the explanation. Tasks that cannot be answered by clicking or typing, such as drawing or group work, become essay fields.
${
	hasFigures
		? 'To show a figure of the sources, write ![label](asset:<id>) with an id from the figures of sources.json; the image files are in figures/ under that id, so view one before you use it. Write no other images.'
		: 'Write no images.'
}`;
}
const STYLE_RULES: Record<QuestionStyle, string> = {
	choice: `${QUESTION_STYLES.choice}: exactly one select field with display "radio", or one multiselect field`,
	embedded: `${QUESTION_STYLES.embedded}: several fields, or dropdown, toggle, text and number fields set in text or a table`,
	written: `${QUESTION_STYLES.written}: only essay fields`
};

const ASSET_IMAGE = /(!\[[^\]]*\]\()asset:([0-9a-f-]{36})(\))/g;
const ANY_IMAGE = /!\[[^\]]*\]\(([^)\s]*)[^)]*\)/g;
/** The source figures a Markdown text shows. Any other image is rejected. */
export function figuresIn(text: string, snapshot: Snapshot) {
	const figures = new Set(snapshot.flatMap((source) => source.figures.map((figure) => figure.id)));
	return [...text.matchAll(ANY_IMAGE)].map((match) => {
		const id = /^asset:([0-9a-f-]{36})$/.exec(match[1])?.[1];
		if (!id || !figures.has(id))
			throw new Error(`The image ${match[1]} is not a figure of sources.json.`);
		return id;
	});
}
/** Points a text's figure references at the output's own copies. */
export const useOutputImages = (text: string) =>
	text.replace(
		ASSET_IMAGE,
		(_, open: string, id: string, close: string) => `${open}image:${id}${close}`
	);

/** Which note on a decision the learner can get wrong a question lacks, if any. */
function missingWhy(question: Question) {
	for (const field of question.fields) {
		if (field.type === 'essay') continue;
		if (field.type === 'multiselect' || (field.type === 'select' && field.display === 'radio')) {
			if (field.options.some((option) => !option.why.trim()))
				return `give every option of ${field.id} a why.`;
		} else if (!field.why.trim()) return `give ${field.id} a why.`;
	}
}

/**
 * The questions that keep the rules a schema cannot express, with their citations repaired. A
 * broken question is dropped rather than the whole result; where every exercise must be asked,
 * `askLeftOut` asks one it asked again. Rejects only when every question was dropped.
 */
export function checkQuestions<Q extends Question>(
	questions: Q[],
	context: {
		snapshot: Snapshot;
		styles: QuestionStyle[];
		/** The source exercises these questions were asked to cover. */
		exercises: SourceRef[];
		/** Whether only the assigned exercises may be asked. */
		exercisesOnly?: boolean;
		max: number;
	}
) {
	if (questions.length > context.max)
		throw new Error(`There are ${questions.length} questions; the limit here is ${context.max}.`);
	const assigned = new Set(context.exercises.map(key));
	const check = (question: Question, where: string) => {
		const [problem] = questionProblems(question);
		if (problem) throw new Error(`${where}: ${problem}`);
		question.citations = supportedCitations(question.citations, context.snapshot, where);
		figuresIn(`${question.body}\n${question.explanation}`, context.snapshot);
		const unnoted = missingWhy(question);
		if (unnoted) throw new Error(`${where}: ${unnoted}`);
		if (!question.explanation.trim()) throw new Error(`${where}: write an explanation.`);
		if (question.sourceExercise) {
			if (!assigned.has(key(question.sourceExercise)))
				throw new Error(`${where} names a sourceExercise that was not assigned to this part.`);
		} else if (context.exercisesOnly)
			throw new Error(`${where} has no sourceExercise; ask only the assigned exercises.`);
		else if (!context.styles.includes(questionStyle(question)))
			throw new Error(
				`${where} is a ${questionStyle(question)} question; only ${context.styles.join(', ')} are wanted.`
			);
	};
	const problems: string[] = [];
	const kept = questions.filter((question, i) => {
		try {
			check(question, `Question ${i + 1}`);
			return true;
		} catch (cause) {
			problems.push(safeError(cause));
			return false;
		}
	});
	if (questions.length && !kept.length) throw new Error(problems.slice(0, 3).join(' '));
	return kept;
}

/** The exercises no question asks. */
export function unasked(questions: Question[], exercises: SourceRef[]) {
	const asked = new Set(
		questions.flatMap((q) => (q.sourceExercise ? [key(q.sourceExercise)] : []))
	);
	return exercises.filter((ref) => !asked.has(key(ref)));
}
/** Questions written in one call: a batch of a quiz, or the exercises a batch left out. */
export const questionBatchSchema = z.object({
	questions: z.array(questionDraftSchema).min(1).max(200)
});
/**
 * Asks the assigned exercises a written batch left out, in further calls that ask only those, as
 * long as each call asks at least one more. Returns the new questions in order.
 */
export async function askLeftOut(
	ask: Ask,
	missing: SourceRef[],
	context: { snapshot: Snapshot; styles: QuestionStyle[]; exercises: ExerciseUse }
) {
	const { snapshot, styles } = context;
	const rules = questionRules(
		styles,
		snapshot.some((source) => source.figures.length > 0),
		context.exercises
	);
	const added: Question[] = [];
	let left = missing;
	while (left.length) {
		const exercises = left;
		const { questions } = await checked(
			(feedback) =>
				ask(
					`Write questions for these exercises of the sections of part.json, which were assigned to them but not asked yet, and for nothing else: ${exercises.map((ref) => `${ref.materialId} ${ref.locator}`).join(', ')}. Ask them as the rules below say for assigned exercises, in the language of the sources. ${PART_TEXT}\n${rules}${feedback}`,
					questionBatchSchema
				),
			(result) => {
				result.questions = checkQuestions(result.questions, {
					snapshot,
					styles,
					exercises,
					exercisesOnly: true,
					max: exercises.length * 8
				});
			}
		);
		left = unasked(questions, exercises);
		if (left.length === exercises.length)
			throw new Error(
				`${left.length} assigned exercises have no question: ${left.map((ref) => ref.locator).join(', ')}. Ask every assigned exercise.`
			);
		added.push(...questions);
	}
	return added;
}

const EXTENSIONS: Record<string, string> = {
	'image/png': 'png',
	'image/jpeg': 'jpg',
	'image/webp': 'webp'
};
/** The workspace name of a source figure, where Claude can view it. */
export const figureFile = (figure: { id: string; mimeType: string }) =>
	`figures/${figure.id}.${EXTENSIONS[figure.mimeType] ?? 'bin'}`;

/**
 * Copies the source figures an output shows from the job workspace into the output's own image
 * store, so the output keeps them when a source is processed again or deleted.
 */
export async function storeSourceImages(
	outputId: string,
	workspace: string,
	snapshot: Snapshot,
	ids: string[]
): Promise<OutputImage[]> {
	const images: OutputImage[] = [];
	await mkdir(join(outputDir(outputId), 'images'), { recursive: true, mode: 0o700 });
	for (const id of new Set(ids)) {
		const source = snapshot.find((item) => item.figures.some((figure) => figure.id === id))!;
		const figure = source.figures.find((item) => item.id === id)!;
		const mimeType = z.enum(['image/png', 'image/jpeg', 'image/webp']).parse(figure.mimeType);
		const file = await scopedFile(join(workspace, 'files'), figureFile(figure)).catch(() => {
			throw new Error('A figure of the sources no longer exists. Create this again.');
		});
		await copyFile(file, outputImagePath(outputId, id));
		images.push({
			id,
			origin: 'source',
			label: figure.label,
			mimeType,
			materialId: source.id,
			locator: figure.locator
		});
	}
	return images;
}
