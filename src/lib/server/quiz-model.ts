import { z } from 'zod';
import {
	QUESTION_STYLE_NAMES,
	citationSchema,
	idSchema,
	questionDraftSchema,
	quizParts,
	type Quiz,
	type Snapshot
} from '../domain';
import {
	PART_TEXT,
	checked,
	outlineSchema,
	questionRules,
	sourceRef,
	type Ask,
	type Outline,
	type SectionBatch,
	type SourceRef
} from './outline';

// A quiz modeled on another keeps the base quiz's chapters and parts and asks, for each base
// question, one to three clearly different questions on the same topic area, built similarly and
// as hard, written afresh from the sources. The base quiz is frozen into the job when it is queued,
// so a retry never depends on it still existing.

/** A question of the base quiz as Claude reads it: never one of the sources' exercises itself. */
const baseQuestionSchema = questionDraftSchema
	.omit({ sourceExercise: true })
	.extend({ citations: z.array(citationSchema).max(20) });
export const quizBaseSchema = z.object({
	quizId: idSchema,
	/** The new quiz's title. */
	title: z.string().min(1).max(200),
	chapters: z.array(
		z.object({
			title: z.string(),
			parts: z.array(z.object({ title: z.string(), questions: z.array(baseQuestionSchema) }))
		})
	),
	/** What quizzes already modeled on the same base asked, by the title of the part. */
	earlier: z.array(z.object({ part: z.string(), questions: z.array(z.string()) }))
});
export type QuizBase = z.infer<typeof quizBaseSchema>;

const OUTPUT_IMAGE = /!\[([^\]]*)\]\(image:([A-Za-z0-9_-]{1,64})\)/g;

/**
 * The base quiz as a job keeps it. Its pictures point back at the sources' figures that are still
 * selected, and others are left out; the earlier quizzes modeled on it give its number.
 */
export function quizBase(
	base: { id: string; title: string; quiz: Quiz },
	earlier: Quiz[],
	snapshot: Snapshot
): QuizBase {
	const figures = new Set(snapshot.flatMap((source) => source.figures.map((figure) => figure.id)));
	const toSources = (text: string) =>
		text.replace(OUTPUT_IMAGE, (_, label: string, id: string) =>
			figures.has(id) ? `![${label}](asset:${id})` : ''
		);
	return quizBaseSchema.parse({
		quizId: base.id,
		title: `${base.title.slice(0, 190)} (${earlier.length + 2})`,
		chapters: base.quiz.chapters.map((chapter) => ({
			title: chapter.title,
			parts: chapter.parts.map((part) => ({
				title: part.title,
				questions: part.questions.map((question) => ({
					...question,
					body: toSources(question.body),
					explanation: toSources(question.explanation)
				}))
			}))
		})),
		earlier: earlier.flatMap((quiz) =>
			quizParts(quiz).map((part) => ({
				part: part.title,
				questions: part.questions.map((question) => question.body.replace(OUTPUT_IMAGE, ''))
			}))
		)
	});
}

/** The chunks that teach what each base question asks, named by its id. */
const baseMatchSchema = z.object({
	questions: z
		.array(
			z.object({
				id: z.string().min(1).max(80),
				topic: z.string().min(1).max(200),
				locators: z.array(sourceRef).max(600)
			})
		)
		.min(1)
		.max(5000)
});
type BaseMatch = z.infer<typeof baseMatchSchema>;

const key = (ref: SourceRef) => `${ref.materialId} ${ref.locator}`;
/**
 * The outline of a quiz modeled on the base: its chapters and parts, with a section for each base
 * question the sources teach. Locators the sources do not have are dropped and so is a question
 * left without chunks on purpose; a question missing, or one whose every chunk is unknown, is
 * rejected so that the match is made again.
 */
export function baseOutline(base: QuizBase, match: BaseMatch, snapshot: Snapshot): Outline {
	const known = new Set(
		snapshot.flatMap((source) =>
			source.chunks.map((chunk) => key({ materialId: source.id, locator: chunk.locator }))
		)
	);
	const found = new Map<string, { topic: string; locators: SourceRef[] }>();
	const unknown: string[] = [];
	for (const item of match.questions) {
		if (found.has(item.id)) continue;
		const locators = item.locators.filter((ref) => known.has(key(ref)));
		if (item.locators.length && !locators.length) unknown.push(item.id);
		found.set(item.id, { topic: item.topic, locators });
	}
	const list = (ids: string[]) => ids.slice(0, 10).join(', ') + (ids.length > 10 ? ', …' : '');
	const missing = base.chapters
		.flatMap((chapter) => chapter.parts.flatMap((part) => part.questions))
		.map((question) => question.id)
		.filter((id) => !found.has(id));
	if (missing.length)
		throw new Error(`Name every question of base.json. Missing: ${list(missing)}.`);
	if (unknown.length)
		throw new Error(`These questions name no chunk of sources.json: ${list(unknown)}.`);
	const chapters = base.chapters
		.map((chapter) => ({
			title: chapter.title,
			parts: chapter.parts
				.map((part) => ({
					title: part.title,
					sections: part.questions.flatMap((question) => {
						const { topic, locators } = found.get(question.id)!;
						return locators.length
							? [{ title: topic, locators, exercises: [], baseQuestion: question.id }]
							: [];
					})
				}))
				.filter((part) => part.sections.length)
		}))
		.filter((chapter) => chapter.parts.length);
	if (!chapters.length) throw new Error('The selected sources teach nothing the base quiz asks.');
	return outlineSchema.parse({ title: base.title, chapters });
}

/**
 * Has Claude name the chunks that teach the topic area of each question of base.json, which the
 * job has written to its workspace, and builds the new quiz's outline from them.
 */
export async function matchBase(ask: Ask, base: QuizBase, snapshot: Snapshot) {
	const task =
		'base.json holds the quiz a new quiz is modeled on, chapter by chapter and part by part. The new quiz asks other questions on the same topic areas. For every question of base.json, by its id, name the chunks of sources.json that teach its topic area, as materialId and locator pairs: everything a different question on that area could draw on, usually the whole subsection, not only what the question itself asks (its citations may help where they still exist). Give its topic area in a few plain words in the language of the sources. Leave locators empty only when the selected sources do not teach that area at all; the question then gets no successor. Use run_command with Python to list the ids of base.json and the locators of sources.json instead of typing them from memory.';
	const match = await checked(
		(feedback) => ask(task + feedback, baseMatchSchema),
		(result) => void baseOutline(base, result, snapshot)
	);
	return baseOutline(base, match, snapshot);
}

/**
 * What part.json adds for a batch of a modeled quiz: the base question of each of its sections, by
 * the section's number, and what earlier quizzes modeled on the same base asked in this part.
 */
export function basePartData(base: QuizBase, outline: Outline, batch: SectionBatch) {
	const questions = new Map(
		base.chapters.flatMap((chapter) =>
			chapter.parts.flatMap((part) => part.questions.map((question) => [question.id, question]))
		)
	);
	const part = outline.chapters[batch.chapter].parts[batch.part].title;
	return {
		baseQuestions: batch.sections.flatMap(({ index, section }) => {
			const question = section.baseQuestion && questions.get(section.baseQuestion);
			return question ? [{ section: index + 1, ...question }] : [];
		}),
		earlier: base.earlier.filter((item) => item.part === part).flatMap((item) => item.questions)
	};
}

/** The task of each batch of a modeled quiz, which asks `perBaseQuestion` questions per section. */
export const baseTask = (hasFigures: boolean, hasEarlier: boolean, perBaseQuestion: number) =>
	`Write the questions of a new quiz modeled on another one, for the sections of part.json, in the language of the sources. Each section stands for one question of the base quiz, given in baseQuestions under the section's number, and names the chunks that teach its topic area. ${PART_TEXT} For each section write ${
		perBaseQuestion === 1 ? 'one question' : `${perBaseQuestion} questions, one after another,`
	} on the same topic area that clearly differ from the base question: ask another aspect, concept, case or step that the chunks teach, never the same question with other values, names or wording. Build each similarly, with similar kinds of fields in a similar layout, and make it as hard as the base question. Parts of the base question, such as its setting or one of its steps, may return as long as the question as a whole asks something else.${
		perBaseQuestion > 1 ? ' The questions of a section also differ clearly from one another.' : ''
	} Take what is right from the section's chunks rather than from the base question, and cite them.${
		hasEarlier
			? ' earlier in part.json holds questions that quizzes modeled on the same base quiz already asked in this part: ask other things than those as well.'
			: ''
	} Leave sourceExercise unset.
${questionRules(QUESTION_STYLE_NAMES, hasFigures, 'whole')}`;
