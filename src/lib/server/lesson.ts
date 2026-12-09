import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import {
	COVERAGE_BRIEFS,
	citationSchema,
	lessonQuestionDraftSchema,
	lessonSchema,
	lessonSections,
	type Citation,
	type Coverage,
	type Lesson,
	type OutputImage,
	type QuestionStyle,
	type Slide,
	type Snapshot
} from '../domain';
import { supportedCitations } from './citations';
import { imageType } from './figures';
import {
	PART_TEXT,
	QUESTIONS_PER_SECTION,
	SPOKEN_STYLE,
	askLeftOut,
	checkQuestions,
	figuresIn,
	outputDir,
	outputImagePath,
	questionRules,
	removePlan,
	sectionBatches,
	storeSourceImages,
	unasked,
	useOutputImages,
	writeOutlined,
	type Outline,
	type SectionBatch,
	type StagedRun
} from './outline';
import { writeAtomic } from './voicing';

// A lesson explains its sources chapter by chapter and part by part: each section is a few beats
// (a slide and what the tutor says about it), with questions the learner answers by typing and
// clicking asked after the beats that taught what they need.

/** A slide as Claude writes it: a figure of the sources by its id, Markdown content or a picture to generate. */
const slideDraftSchema = z.discriminatedUnion('kind', [
	z.object({
		kind: z.literal('figure'),
		figure: z.string().min(1).max(64),
		caption: z.string().max(400)
	}),
	z.object({ kind: z.literal('content'), markdown: z.string().min(1).max(6000) }),
	z.object({
		kind: z.literal('illustration'),
		prompt: z.string().min(1).max(1500),
		caption: z.string().max(400)
	})
]);
const sectionDraftSchema = z.object({
	title: z.string().min(1).max(200),
	beats: z
		.array(z.object({ narration: z.string().trim().min(1).max(1500), slide: slideDraftSchema }))
		.min(1)
		.max(5),
	questions: z.array(lessonQuestionDraftSchema).max(200),
	citations: z.array(citationSchema).min(1).max(20)
});
/** A few sections as Claude writes them in one call: one per section of the batch, in order. */
export const lessonBatchSchema = z.object({
	sections: z.array(sectionDraftSchema).min(1).max(30)
});
type LessonBatch = z.infer<typeof lessonBatchSchema>;
type SectionDraft = LessonBatch['sections'][number];

function batchTask(
	coverage: Coverage,
	styles: QuestionStyle[],
	hasFigures: boolean,
	illustrated: boolean
) {
	return `Write consecutive sections of one chapter of an illustrated lesson on the selected sources.json, in the language of the sources. part.json holds these sections, each with the chunks it teaches from (locators) and the exercises assigned to it, along with the chapter and part they belong to and the titles of the sections before and after them, which are written separately. ${PART_TEXT} ${COVERAGE_BRIEFS[coverage]} Return exactly one section per section of part.json, in the same order and with the same titles.
A section's narration teaches everything its questions need, including the exercises assigned to it: the learner may only listen, so a term, fact or formula that appears only on a slide is not taught. A question may follow any beat: a short check right after the beat that taught what it asks keeps the learner listening, while questions that combine several beats, and the assigned exercises, come after the last beat. No question needs anything a later beat teaches.
beats: one to five steps, each one idea shown on a slide while a tutor speaks. narration: 40 to 120 words of spoken text addressed to the learner as "you": a concrete example or case first, then the general idea. ${SPOKEN_STYLE} Plain spoken text only: no Markdown, lists, symbols, citations or mentions of the slide; write numbers, units and abbreviations as they are spoken. slide: what the learner looks at while listening to the narration, so it shows what the narration says, adds nothing it does not say, and can be taken in at a glance, with nothing to read at length. Choose for each beat, from all the kinds below, the slide that best supports its narration; an idea with something to see, such as a structure, a process, a relation or a comparison, is usually best shown as a picture or diagram.${
		hasFigures
			? ' kind "figure": a figure of the sources, by its id from the figures of sources.json, with a one-sentence caption. The image files are in figures/ under that id: view a figure before you choose it, and choose it only when it is sharp enough to read easily and shows what the narration explains without much else. Imperfect quality is fine, but leave out blurry or heavily pixelated figures, figures that do not help with this beat, and crops of whole slides or pages crowded with text, tables, headers or logos.'
			: ''
	} kind "content": Markdown with at most about sixty words that condenses what the narration says instead of repeating its sentences, such as a few key points, a small table, a formula in LaTeX ($…$) or a \`\`\`mermaid diagram of a process or structure.${
		illustrated
			? ' kind "illustration": a picture generated from prompt, which describes one clean explanatory diagram or illustration in the style of a textbook figure, on a white background, with at most a few short labels in the language of the sources and no long text; caption says in one sentence what it shows. A picture can show what text and boxes cannot, such as a concrete example, an object, a scene, a spatial arrangement or an analogy.'
			: ''
	}
questions: about ${QUESTIONS_PER_SECTION[coverage]} questions that check what this section taught, plus the exercises assigned to the section as the rules below say, in the order they are asked. after: the number of the beat a question follows. A section that only introduces the chapter may ask nothing.
citations: the evidence for the section's explanation.
${questionRules(styles, hasFigures, coverage === 'comprehensive' ? 'steps' : 'fitting')}`;
}

/** The figures of the sources some sections show on slides and in their questions. */
function sectionFigures(sections: SectionDraft[], snapshot: Snapshot) {
	const known = new Set(snapshot.flatMap((source) => source.figures.map((figure) => figure.id)));
	return sections.flatMap((section) => [
		...section.beats.flatMap(({ slide }) => {
			if (slide.kind === 'content') return figuresIn(slide.markdown, snapshot);
			if (slide.kind === 'illustration') return [];
			if (!known.has(slide.figure))
				throw new Error(`The slide figure ${slide.figure} is not a figure of sources.json.`);
			return [slide.figure];
		}),
		...section.questions.flatMap((question) =>
			figuresIn(`${question.body}\n${question.explanation}`, snapshot)
		)
	]);
}

/** Rejects sections that do not follow their batch, and drops the questions that break the rules. */
export function checkBatch(
	draft: LessonBatch,
	batch: SectionBatch,
	context: { snapshot: Snapshot; styles: QuestionStyle[]; illustrated: boolean }
) {
	if (
		!context.illustrated &&
		draft.sections.some((section) =>
			section.beats.some((beat) => beat.slide.kind === 'illustration')
		)
	)
		throw new Error('Illustrations are switched off; use a figure of the sources or content.');
	if (draft.sections.length !== batch.sections.length)
		throw new Error(
			`part.json has ${batch.sections.length} sections; you returned ${draft.sections.length}.`
		);
	for (const [i, section] of draft.sections.entries()) {
		try {
			section.citations = supportedCitations(
				section.citations,
				context.snapshot,
				'The explanation'
			);
			const { exercises } = batch.sections[i].section;
			const last = section.beats.length;
			section.questions = checkQuestions(section.questions, {
				snapshot: context.snapshot,
				styles: context.styles,
				exercises,
				// A long exercise is asked step by step in several questions.
				max: 12 + exercises.length * 8
			})
				// A question placed past the last beat is asked after it.
				.map((question) => ({ ...question, after: Math.min(question.after, last) }))
				.sort((a, b) => a.after - b.after);
		} catch (cause) {
			throw new Error(`Section ${i + 1}: ${cause instanceof Error ? cause.message : cause}`, {
				cause
			});
		}
	}
	// After the questions, so that one showing an image of nowhere is dropped, not the batch.
	sectionFigures(draft.sections, context.snapshot);
}

const number = (value: number) => String(value + 1).padStart(2, '0');
/** The outline as readable Markdown: the lesson's table of contents. */
const contents = (lesson: Lesson) =>
	lesson.chapters
		.map((chapter, i) =>
			[
				`## ${i + 1}. ${chapter.title}`,
				...chapter.parts.map((part, p) => {
					const sections = part.sections.map((section) => `- ${section.title}`).join('\n');
					return chapter.parts.length > 1
						? `### Part ${p + 1}: ${part.title}\n\n${sections}`
						: sections;
				})
			].join('\n\n')
		)
		.join('\n\n');

export interface LessonRun extends StagedRun {
	workspace: string;
	snapshot: Snapshot;
	coverage: Coverage;
	styles: QuestionStyle[];
	/** Generates a picture from a prompt; absent when illustrations are switched off. */
	illustrate?: (prompt: string, signal: AbortSignal) => Promise<{ data: Buffer; mimeType: string }>;
}
/** A generated slide's id, by chapter, section within the chapter, and beat. */
const generatedId = (c: number, s: number, b: number) => `gen-c${number(c)}s${number(s)}b${b + 1}`;
/** The pictures the written sections ask to be generated, in order. */
export function wantedIllustrations(outline: Outline, written: LessonBatch[]) {
	const batches = sectionBatches(outline);
	return written.flatMap((draft, i) =>
		draft.sections.flatMap((section, k) =>
			section.beats.flatMap((beat, b) =>
				beat.slide.kind === 'illustration'
					? [
							{
								id: generatedId(batches[i].chapter, batches[i].sections[k].index, b),
								prompt: beat.slide.prompt,
								label: beat.slide.caption
							}
						]
					: []
			)
		)
	);
}
const GENERATED_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
/**
 * Generates the illustrations the chapters ask for into the output's image store. A picture that
 * is already there is kept, so a retried job pays for no image twice.
 */
async function illustrate(
	run: LessonRun,
	outline: Outline,
	written: LessonBatch[]
): Promise<OutputImage[]> {
	const wanted = wantedIllustrations(outline, written);
	if (!wanted.length) return [];
	if (!run.illustrate) throw new Error('Illustrations are switched off.');
	await mkdir(join(outputDir(run.jobId), 'images'), { recursive: true, mode: 0o700 });
	const images: OutputImage[] = [];
	for (const [i, image] of wanted.entries()) {
		run.signal.throwIfAborted();
		const path = outputImagePath(run.jobId, image.id);
		let mimeType = await readFile(path).then(imageType, () => undefined);
		if (!mimeType) {
			run.progress(`Illustrating slide ${i + 1} of ${wanted.length}`);
			const generated = await run.illustrate(image.prompt, run.signal);
			await writeAtomic(path, generated.data);
			mimeType = imageType(generated.data);
		}
		images.push({
			id: image.id,
			origin: 'generated',
			label: image.label.slice(0, 200),
			mimeType: z.enum(GENERATED_TYPES).parse(mimeType)
		});
	}
	return images;
}

/**
 * Writes a lesson: an outline of chapters, parts and sections, then a few sections per call. The
 * outline and every finished batch are kept in the output's plan, so a retry continues with the
 * first batch that is missing.
 */
export async function writeLesson(run: LessonRun) {
	const { snapshot, coverage, styles } = run;
	const hasFigures = snapshot.some((source) => source.figures.length > 0);
	const illustrated = Boolean(run.illustrate);
	const task = batchTask(coverage, styles, hasFigures, illustrated);
	const { outline, batches, written } = await writeOutlined(run, snapshot, {
		purpose: 'an illustrated lesson that explains the sources step by step',
		coverage,
		schema: lessonBatchSchema,
		task: () => task,
		check: (draft, batch) => checkBatch(draft, batch, { snapshot, styles, illustrated }),
		// At comprehensive coverage every exercise is asked; those left out join their section.
		complete: async (draft, batch) => {
			if (coverage !== 'comprehensive') return draft;
			const missing = batch.sections.flatMap(({ section }, k) =>
				unasked(draft.sections[k].questions, section.exercises)
			);
			if (!missing.length) return draft;
			for (const question of await askLeftOut(run.ask, missing, {
				snapshot,
				styles,
				exercises: 'steps'
			})) {
				const { materialId, locator } = question.sourceExercise!;
				const k = batch.sections.findIndex(({ section }) =>
					section.exercises.some((ref) => ref.materialId === materialId && ref.locator === locator)
				);
				draft.sections[k].questions.push({ ...question, after: draft.sections[k].beats.length });
			}
			return draft;
		}
	});
	const images = [
		...(await storeSourceImages(
			run.jobId,
			run.workspace,
			snapshot,
			sectionFigures(
				written.flatMap((draft) => draft.sections),
				snapshot
			)
		)),
		...(await illustrate(run, outline, written))
	];
	const section = (c: number, s: number, title: string, draft: SectionDraft) => {
		const id = `c${number(c)}s${number(s)}`;
		return {
			id,
			title,
			citations: draft.citations,
			beats: draft.beats.map((beat, b) => ({
				id: `${id}b${b + 1}`,
				narration: beat.narration,
				slide: ((): Slide => {
					const { slide } = beat;
					if (slide.kind === 'content')
						return { kind: 'content', markdown: useOutputImages(slide.markdown) };
					return {
						kind: 'image',
						image: slide.kind === 'figure' ? slide.figure : generatedId(c, s, b),
						caption: slide.caption
					};
				})()
			})),
			questions: draft.questions.map((question, q) => ({
				...question,
				id: `${id}q${q + 1}`,
				body: useOutputImages(question.body),
				explanation: useOutputImages(question.explanation)
			}))
		};
	};
	const lesson = lessonSchema.parse({
		title: outline.title,
		images,
		chapters: outline.chapters.map((chapter, c) => ({
			id: `c${number(c)}`,
			title: chapter.title,
			parts: chapter.parts.map((part, p) => ({
				id: `c${number(c)}p${number(p)}`,
				title: part.title,
				sections: batches.flatMap((batch, i) =>
					batch.chapter === c && batch.part === p
						? batch.sections.map((entry, k) =>
								section(c, entry.index, entry.section.title, written[i].sections[k])
							)
						: []
				)
			}))
		}))
	});
	const citations: Citation[] = lessonSections(lesson).flatMap((item) => [
		...item.citations,
		...item.questions.flatMap((question) => question.citations)
	]);
	return { lesson, content: contents(lesson), citations };
}

/** Forgets the stages of a lesson once it is saved. */
export const finishLesson = (jobId: string) => removePlan(jobId);
