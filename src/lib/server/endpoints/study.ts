import { rm } from 'node:fs/promises';
import { reviewDirectory } from '../review-checkpoints';
import { error } from '@sveltejs/kit';
import { and, asc, desc, eq, inArray, isNotNull, or, sql, type SQL } from 'drizzle-orm';
import { db, type Transaction } from '../db';
import * as t from '../db/schema';
import {
	answerInput,
	attemptInput,
	idSchema,
	lessonQuestions,
	lessonSchema,
	lessonVoiceInput,
	outputPatchInput,
	planSittings,
	questionAddInput,
	questionPutInput,
	quizParts,
	quizQuestions,
	quizSchema,
	studyPlanSchema,
	studyRunInput,
	type Answer,
	type LessonVoice,
	type QuestionEdit,
	type Quiz,
	type QuizAttempt,
	type ProviderLimitInfo,
	type StudyAnswer,
	type StudyRun
} from '../../domain';
import { released, settleJobTarget } from '../jobs';
import { gradeQuestion } from '../grading';
import { addQuestion, askedTheSame, regraded, removeQuestion, replaceQuestion } from '../quiz-edit';
import { outputImagePath, removeOutputFiles } from '../outline';
import { speechCatalog } from '../elevenlabs';
import { beatSentences, ensureClip, existingClip, removeClips } from '../lesson-voice';
import { offeredModel } from '../claude';
import { jobCheckpoint } from '../job-checkpoints';
import { audioFile, removeAudioFiles } from '../audio';
import { safeError } from '../config';
import { accepted, created, download, ok, readJson, type Handler } from './http';
import {
	JOBS_WITH_FILES,
	hasActiveJob,
	isUniqueViolation,
	jobIsActive,
	jobIsInterrupted,
	lockProject,
	latestMaterialJob,
	resumeReview,
	type Job
} from './queries';

const jobLimit = (job: Job): ProviderLimitInfo | undefined =>
	job.limitProvider
		? { provider: job.limitProvider, resetsAt: job.resetsAt?.toISOString() ?? null }
		: undefined;

// Expose only application-owned activity labels, never model output.
function publicActivity(job: Job) {
	if (job.status === 'queued')
		return ['Waiting to retry', 'Waiting to retry after restart', 'Waiting to resume'].includes(
			job.progress
		)
			? job.progress
			: 'Waiting to start';
	if (
		job.kind === 'ingest' &&
		/^(Extracting text|Extracting the audio|Transcribing the audio|Converting the document with LibreOffice|Reading workbook cells, formulas and charts|Extracting source content|Rendering (?:page|slide|spreadsheet region) \d+ of \d+|Reading (?:page|slide) \d+ of \d+ with OCR)$/.test(
			job.progress
		)
	)
		return job.progress;
	return '';
}

// Job payloads and source snapshots stay on the server.
export const publicJob = async (job: Job) => ({
	...(await jobCheckpoint(job).then(
		(checkpoint) => ({ checkpoint }),
		() => ({ checkpointUnavailable: true })
	)),
	limit: jobLimit(job),
	id: job.id,
	projectId: job.projectId,
	materialId: job.materialId,
	kind: job.kind,
	status: job.status,
	progress: publicActivity(job),
	...(job.review && { review: job.review }),
	error: job.error,
	outputId: job.outputId,
	conversationId: job.conversationId,
	answerId: job.answerId,
	createdAt: job.createdAt,
	updatedAt: job.updatedAt
});
export const publicOutput = (output: typeof t.outputs.$inferSelect) => ({
	id: output.id,
	projectId: output.projectId,
	kind: output.kind,
	title: output.title,
	content: output.content,
	quiz: output.quiz,
	audio: output.audio,
	study: output.study,
	lesson: output.lesson,
	options: output.options,
	citations: output.citations,
	materialIds: output.materialIds,
	modelId: output.modelId,
	createdAt: output.createdAt
});

/** A conversation with its messages, oldest first. */
export async function conversationDetails(id: string | undefined) {
	const [conversation] = await db()
		.select()
		.from(t.conversations)
		.where(eq(t.conversations.id, idSchema.parse(id)));
	if (!conversation) error(404, 'Conversation not found.');
	return {
		conversation,
		messages: await db()
			.select()
			.from(t.messages)
			.where(eq(t.messages.conversationId, conversation.id))
			.orderBy(asc(t.messages.createdAt))
	};
}
async function findOutput(id: string | undefined) {
	const [output] = await db()
		.select()
		.from(t.outputs)
		.where(eq(t.outputs.id, idSchema.parse(id)));
	if (!output) error(404, 'This study tool was not found.');
	return output;
}
export const publicAnswer = (row: typeof t.studyAnswers.$inferSelect): StudyAnswer => ({
	id: row.id,
	segmentIndex: row.segmentIndex,
	attempt: row.attempt,
	answer: row.answer,
	verdict: row.verdict,
	next: row.next,
	gap: row.gap,
	feedback: row.feedback,
	createdAt: row.createdAt.toISOString()
});
/** A study session's runs with their answers, newest run first and answers in order. */
export async function studyRuns(outputId: string): Promise<StudyRun[]> {
	const runs = await db()
		.select()
		.from(t.studyRuns)
		.where(eq(t.studyRuns.outputId, outputId))
		.orderBy(desc(t.studyRuns.createdAt));
	const answers = runs.length
		? await db()
				.select()
				.from(t.studyAnswers)
				.where(
					inArray(
						t.studyAnswers.runId,
						runs.map((run) => run.id)
					)
				)
				.orderBy(asc(t.studyAnswers.segmentIndex), asc(t.studyAnswers.attempt))
		: [];
	return runs.map((run) => ({
		id: run.id,
		outputId: run.outputId,
		partIndex: run.partIndex,
		status: run.status,
		segmentIndex: run.segmentIndex,
		attempt: run.attempt,
		createdAt: run.createdAt.toISOString(),
		completedAt: run.completedAt?.toISOString() ?? null,
		answers: answers.filter((answer) => answer.runId === run.id).map(publicAnswer)
	}));
}
export const publicQuestionAnswer = (row: typeof t.answers.$inferSelect): Answer => ({
	id: row.id,
	attemptId: row.attemptId,
	questionId: row.questionId,
	values: row.values,
	result: row.result,
	status: row.status,
	feedback: row.feedback,
	createdAt: row.createdAt.toISOString()
});
/** The newest answer to each question of a lesson: where the learner stands. */
async function lessonAnswers(outputId: string) {
	const rows = await db()
		.select()
		.from(t.answers)
		.where(eq(t.answers.outputId, outputId))
		.orderBy(desc(t.answers.createdAt));
	const newest = new Map<string, Answer>();
	for (const row of rows)
		if (!newest.has(row.questionId)) newest.set(row.questionId, publicQuestionAnswer(row));
	return [...newest.values()];
}
/** A quiz's attempts, newest first, each with the answers checked in it. */
async function quizAttempts(outputId: string): Promise<QuizAttempt[]> {
	const [attempts, answers] = await Promise.all([
		db()
			.select()
			.from(t.attempts)
			.where(eq(t.attempts.outputId, outputId))
			.orderBy(desc(t.attempts.createdAt)),
		db()
			.select()
			.from(t.answers)
			.where(eq(t.answers.outputId, outputId))
			.orderBy(asc(t.answers.createdAt))
	]);
	return attempts.map((attempt) =>
		publicAttempt(
			attempt,
			answers.filter((answer) => answer.attemptId === attempt.id)
		)
	);
}
const publicAttempt = (
	row: typeof t.attempts.$inferSelect,
	answers: (typeof t.answers.$inferSelect)[]
): QuizAttempt => ({
	id: row.id,
	outputId: row.outputId,
	partId: row.partId,
	practiceId: row.practiceId,
	questionIds: row.questionIds,
	createdAt: row.createdAt.toISOString(),
	answers: answers.map(publicQuestionAnswer)
});
/** The items in a random order. */
function shuffled<T>(items: T[]) {
	const result = [...items];
	for (let i = result.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[result[i], result[j]] = [result[j], result[i]];
	}
	return result;
}
/** An output with what was done with it: quiz attempts, study runs or lesson answers. */
export async function outputDetails(id: string | undefined) {
	const output = await findOutput(id);
	return {
		output: publicOutput(output),
		answers: output.kind === 'lesson' ? await lessonAnswers(output.id) : [],
		attempts: output.kind === 'quiz' ? await quizAttempts(output.id) : [],
		runs: output.kind === 'session' ? await studyRuns(output.id) : []
	};
}

export const conversations: Handler = async ({ method, id, action }) => {
	if (action || method !== 'GET') return;
	return Response.json(await conversationDetails(id));
};

/**
 * The job that grades an answer's written fields with Claude. It names the output, so deleting the
 * output removes it and is refused while it runs.
 */
const gradeJob = (output: typeof t.outputs.$inferSelect, answerId: string, modelId: string) => ({
	projectId: output.projectId,
	kind: 'grade' as const,
	queue: 'interactive' as const,
	answerId,
	outputId: output.id,
	payload: { snapshot: output.sourceSnapshot, modelId }
});

/** Deletes answers with their grading jobs, which would have nothing left to save to. */
async function deleteAnswers(tx: Transaction, scope: SQL) {
	const removed = await tx.delete(t.answers).where(scope).returning({ id: t.answers.id });
	const ids = removed.map((answer) => answer.id);
	if (ids.length) await tx.delete(t.jobs).where(inArray(t.jobs.answerId, ids));
}

/**
 * Adds a question written by hand to a part of a quiz, rewrites one or removes one. Answers to a
 * removed question, or to one that no longer asks what it asked, are deleted; the others are graded
 * again against the new solution.
 */
async function editQuestions(
	output: typeof t.outputs.$inferSelect,
	change:
		| { kind: 'add'; partId: string; question: QuestionEdit }
		| { kind: 'put'; questionId: string; question: QuestionEdit }
		| { kind: 'delete'; questionId: string }
): Promise<Quiz> {
	if (output.kind !== 'quiz') error(404, 'This output is not a quiz.');
	const modelId = change.kind === 'put' ? await offeredModel(output.modelId) : output.modelId;
	return db().transaction(async (tx) => {
		if (!(await lockProject(tx, output.projectId))) error(404, 'Project not found.');
		if (await hasActiveJob(tx, and(eq(t.jobs.outputId, output.id), eq(t.jobs.kind, 'grade'))!))
			error(409, 'Wait for the grading of this quiz to finish first.');
		// Read again under the lock, so edits made meanwhile are kept.
		const [row] = await tx
			.select({ quiz: t.outputs.quiz })
			.from(t.outputs)
			.where(eq(t.outputs.id, output.id));
		if (!row?.quiz) error(404, 'This study tool was not found.');
		const current = quizSchema.parse(row.quiz);
		let quiz: Quiz;
		if (change.kind === 'add') ({ quiz } = addQuestion(current, change.partId, change.question));
		else {
			const asked = and(
				eq(t.answers.outputId, output.id),
				eq(t.answers.questionId, change.questionId)
			)!;
			if (change.kind === 'delete') {
				quiz = removeQuestion(current, change.questionId);
				await deleteAnswers(tx, asked);
			} else {
				const replaced = replaceQuestion(current, change.questionId, change.question);
				quiz = replaced.quiz;
				if (!askedTheSame(replaced.before, replaced.after)) await deleteAnswers(tx, asked);
				else
					for (const answer of await tx.select().from(t.answers).where(asked)) {
						// Failed grading is checked again by the learner, against the new solution.
						if (answer.status !== 'graded') continue;
						const result = regraded(replaced.before, replaced.after, answer);
						const pending = result.state === 'pending';
						await tx
							.update(t.answers)
							.set({
								result,
								status: pending ? 'grading' : 'graded',
								...(pending ? { feedback: '' } : {})
							})
							.where(eq(t.answers.id, answer.id));
						if (pending) await tx.insert(t.jobs).values(gradeJob(output, answer.id, modelId));
					}
			}
		}
		await tx
			.update(t.outputs)
			.set({ quiz, citations: quizQuestions(quiz).flatMap((question) => question.citations) })
			.where(eq(t.outputs.id, output.id));
		return quiz;
	});
}

export const outputs: Handler = async ({ event, method, id, action, seq }) => {
	if (!action && method === 'GET') return Response.json(await outputDetails(id));
	const output = await findOutput(id);
	if (!action && method === 'PATCH') {
		const { title } = outputPatchInput.parse(await readJson(event));
		const [renamed] = await db()
			.update(t.outputs)
			.set({ title: title.trim() })
			.where(eq(t.outputs.id, output.id))
			.returning();
		if (!renamed) error(404, 'This study tool was not found.');
		return Response.json({ output: publicOutput(renamed) });
	}
	if (!action && method === 'DELETE') {
		await db().transaction(async (tx) => {
			if (!(await lockProject(tx, output.projectId))) error(404, 'Project not found.');
			// The job that made it shares its id; grading and voicing jobs name it.
			const ownJobs = or(eq(t.jobs.id, output.id), eq(t.jobs.outputId, output.id))!;
			if (await hasActiveJob(tx, ownJobs))
				error(409, 'Wait for the grading or voicing of this study tool, or cancel it, first.');
			await tx.delete(t.jobs).where(ownJobs);
			await tx.delete(t.outputs).where(eq(t.outputs.id, output.id));
		});
		for (const result of await Promise.allSettled([
			removeOutputFiles(output.id),
			removeAudioFiles(output.id)
		]))
			if (result.status === 'rejected')
				console.error('Study tool file cleanup failed:', safeError(result.reason));
		return ok();
	}
	if (action === 'questions' && !seq && method === 'POST') {
		const { partId, question } = questionAddInput.parse(await readJson(event));
		return created({ quiz: await editQuestions(output, { kind: 'add', partId, question }) });
	}
	if (action === 'questions' && seq && method === 'PUT') {
		const { question } = questionPutInput.parse(await readJson(event));
		return Response.json({
			quiz: await editQuestions(output, { kind: 'put', questionId: seq, question })
		});
	}
	if (action === 'questions' && seq && method === 'DELETE')
		return Response.json({
			quiz: await editQuestions(output, { kind: 'delete', questionId: seq })
		});
	if (action === 'audio' && method === 'GET') {
		if (output.kind !== 'audio') error(404, 'This output has no audio.');
		return download(event, audioFile(output.id), 'audio/mpeg', `${output.title}.mp3`);
	}
	if (action === 'runs' && method === 'POST') {
		if (!output.study) error(404, 'This output is not a study session.');
		const { part } = studyRunInput.parse(await readJson(event));
		const sitting = planSittings(studyPlanSchema.parse(output.study.plan))[part];
		if (!sitting) error(404, 'This part of the session was not found.');
		// Resuming continues the sitting's open run, so its position and answers carry over.
		const run = await db().transaction(async (tx) => {
			await lockProject(tx, output.projectId);
			const [active] = await tx
				.select({ id: t.studyRuns.id })
				.from(t.studyRuns)
				.where(
					and(
						eq(t.studyRuns.outputId, output.id),
						eq(t.studyRuns.partIndex, part),
						eq(t.studyRuns.status, 'active')
					)
				)
				.limit(1);
			if (active) return active;
			const [created] = await tx
				.insert(t.studyRuns)
				.values({ outputId: output.id, partIndex: part, segmentIndex: sitting.first })
				.returning({ id: t.studyRuns.id });
			return created;
		});
		return Response.json({ runId: run.id });
	}
	if (action === 'images' && method === 'GET') {
		// The id is looked up in the output's own list and never becomes part of a path unchecked.
		const images = output.quiz?.images ?? output.lesson?.lesson.images ?? [];
		const image = images.find((item) => item.id === seq);
		if (!image) error(404, 'Image not found.');
		return download(event, outputImagePath(output.id, image.id), image.mimeType, image.label);
	}
	if (action === 'clips' && seq) {
		// Voicing costs credits, so only a POST does it; a GET just serves what exists. The POST
		// answers with an explanation's sentences and their times, for the text to follow the voice.
		if (method === 'POST') {
			await ensureClip(output, seq);
			return Response.json({ sentences: await beatSentences(output, seq) });
		}
		if (method === 'GET') {
			const clip = await existingClip(output.id, seq);
			if (!clip) error(404, 'This clip has not been voiced yet.');
			return download(event, clip, 'audio/mpeg', `${seq}.mp3`);
		}
	}
	if (action === 'voice' && (method === 'PUT' || method === 'DELETE')) {
		const info = output.lesson;
		if (!info) error(404, 'This output is not a lesson.');
		let voice: Omit<LessonVoice, 'mode'> | null = null;
		if (method === 'PUT') {
			const input = lessonVoiceInput.parse(await readJson(event));
			const { voices, models } = await speechCatalog();
			const chosen = voices.find((item) => item.voiceId === input.voiceId);
			const model = models.find((item) => item.modelId === input.speechModelId);
			if (!chosen || !model)
				error(409, 'This voice or speech model is no longer available. Reload the page.');
			voice = {
				voiceId: chosen.voiceId,
				voiceName: chosen.name,
				speechModelId: model.modelId,
				speechModelName: model.name
			};
		}
		const same =
			voice?.voiceId === info.voice?.voiceId && voice?.speechModelId === info.voice?.speechModelId;
		const saved: LessonVoice | null = voice && {
			...voice,
			mode: (same && info.voice?.mode) || 'onDemand'
		};
		await db().transaction(async (tx) => {
			await tx
				.update(t.outputs)
				.set({ lesson: { ...info, voice: saved } })
				.where(eq(t.outputs.id, output.id));
			// A job voicing everything belongs to the voice it was asked for.
			if (!same)
				await tx
					.delete(t.jobs)
					.where(and(eq(t.jobs.outputId, output.id), eq(t.jobs.kind, 'voice')));
		});
		// Clips in another voice are of no use any more.
		if (!same) await removeClips(output.id);
		return Response.json({ voice: saved });
	}
	if (action === 'voice-all' && method === 'POST') {
		if (!output.lesson?.voice) error(409, 'This lesson has no voice. Choose one first.');
		const job = await db().transaction(async (tx) => {
			await lockProject(tx, output.projectId);
			// Only the mode is written, so a voice changed in the meantime stays.
			await tx
				.update(t.outputs)
				.set({ lesson: sql`jsonb_set(${t.outputs.lesson}, '{voice,mode}', '"all"')` })
				.where(
					and(
						eq(t.outputs.id, output.id),
						sql`jsonb_typeof(${t.outputs.lesson} -> 'voice') = 'object'`
					)
				);
			const [active] = await tx
				.select()
				.from(t.jobs)
				.where(and(eq(t.jobs.outputId, output.id), eq(t.jobs.kind, 'voice'), jobIsActive))
				.limit(1);
			if (active) return active;
			const [queued] = await tx
				.insert(t.jobs)
				.values({
					projectId: output.projectId,
					kind: 'voice',
					queue: 'speech',
					outputId: output.id
				})
				.returning();
			return queued;
		});
		return accepted({ jobId: job.id });
	}
	if (action === 'answers' && method === 'DELETE') {
		if (output.kind !== 'lesson') error(404, 'This output is not a lesson.');
		await db().transaction((tx) => deleteAnswers(tx, eq(t.answers.outputId, output.id)));
		return ok();
	}
	if (action === 'answers' && method === 'POST') {
		const { attemptId, ...answer } = answerInput.parse(await readJson(event));
		let attempt: typeof t.attempts.$inferSelect | undefined;
		let questions;
		if (output.kind === 'lesson' && output.lesson && !attemptId) {
			questions = lessonQuestions(lessonSchema.parse(output.lesson.lesson));
		} else if (output.kind === 'quiz' && attemptId) {
			// A quiz answer is checked within an attempt, against the questions of its part.
			[attempt] = await db()
				.select()
				.from(t.attempts)
				.where(and(eq(t.attempts.id, attemptId), eq(t.attempts.outputId, output.id)));
			if (!attempt) error(404, 'This attempt was not found.');
			const { partId, questionIds } = attempt;
			const quiz = quizSchema.parse(output.quiz);
			// A practice round asks the questions it was given, from anywhere in the quiz.
			questions = partId
				? quizParts(quiz).find((part) => part.id === partId)?.questions
				: quizQuestions(quiz).filter((question) => questionIds.includes(question.id));
		} else error(404, 'This output takes no answers.');
		const question = questions?.find((item) => item.id === answer.questionId);
		if (!question) error(404, 'Question not found.');
		// Everything but free text is graded here and now, without Claude; an empty answer scores
		// nothing and shows the solution.
		const result = gradeQuestion(question, answer.values);
		const written = result.state === 'pending';
		const modelId = written ? await offeredModel(output.modelId) : output.modelId;
		const saved = await db().transaction(async (tx) => {
			await lockProject(tx, output.projectId);
			const values = {
				values: answer.values,
				result,
				status: written ? ('grading' as const) : ('graded' as const),
				feedback: ''
			};
			let row: typeof t.answers.$inferSelect | undefined;
			if (attempt) {
				const [checked] = await tx
					.select()
					.from(t.answers)
					.where(and(eq(t.answers.attemptId, attempt.id), eq(t.answers.questionId, question.id)));
				// A quiz question is checked once per attempt; only failed grading may be redone.
				if (checked && checked.status !== 'failed')
					error(409, 'This question was already checked.');
				if (checked)
					[row] = await tx
						.update(t.answers)
						.set(values)
						.where(eq(t.answers.id, checked.id))
						.returning();
			}
			if (!row)
				[row] = await tx
					.insert(t.answers)
					.values({
						outputId: output.id,
						attemptId: attempt?.id ?? null,
						questionId: question.id,
						...values
					})
					.returning();
			if (!written) return { row, job: undefined };
			const [job] = await tx
				.insert(t.jobs)
				.values(gradeJob(output, row.id, modelId))
				.returning();
			return { row, job };
		});
		return accepted({ answer: publicQuestionAnswer(saved.row), jobId: saved.job?.id });
	}
	if (action === 'attempts' && method === 'POST') {
		if (output.kind !== 'quiz') error(404, 'This output is not a quiz.');
		const input = attemptInput.parse(await readJson(event));
		const quiz = quizSchema.parse(output.quiz);
		// A quiz is taken part by part: an attempt holds the answers to one part's questions.
		if ('partId' in input && !quizParts(quiz).some((part) => part.id === input.partId))
			error(404, 'This part of the quiz was not found.');
		const attempt = await db().transaction(async (tx) => {
			await lockProject(tx, output.projectId);
			if ('partId' in input) {
				const [row] = await tx
					.insert(t.attempts)
					.values({ outputId: output.id, partId: input.partId })
					.returning();
				return row;
			}
			if (input.practice === 'start') {
				// A practice asks every question of the quiz, in an order of its own.
				const id = crypto.randomUUID();
				const questionIds = shuffled(quizQuestions(quiz).map((question) => question.id));
				const [row] = await tx
					.insert(t.attempts)
					.values({ id, outputId: output.id, practiceId: id, questionIds })
					.returning();
				return row;
			}
			const [last] = await tx
				.select()
				.from(t.attempts)
				.where(and(eq(t.attempts.outputId, output.id), isNotNull(t.attempts.practiceId)))
				.orderBy(desc(t.attempts.createdAt))
				.limit(1);
			if (!last?.practiceId) error(409, 'Start a practice first.');
			const rounds = await tx
				.select({ id: t.attempts.id })
				.from(t.attempts)
				.where(eq(t.attempts.practiceId, last.practiceId));
			const answers = await tx
				.select()
				.from(t.answers)
				.where(
					inArray(
						t.answers.attemptId,
						rounds.map((round) => round.id)
					)
				);
			const graded = (attemptId: string, questionId: string) =>
				answers.find(
					(answer) =>
						answer.attemptId === attemptId &&
						answer.questionId === questionId &&
						answer.status === 'graded'
				);
			// Questions removed from the quiz since the round began are no longer asked.
			const existing = quizQuestions(quiz).map((question) => question.id);
			if (last.questionIds.some((id) => existing.includes(id) && !graded(last.id, id)))
				error(409, 'Finish this round first.');
			// The next round asks again, in a new order, every question not yet fully right in any
			// round: what this round missed, and questions added or changed since.
			const right = new Set(
				answers
					.filter((answer) => answer.status === 'graded' && answer.result.state === 'correct')
					.map((answer) => answer.questionId)
			);
			const missed = existing.filter((id) => !right.has(id));
			if (!missed.length) error(409, 'Every question is right already.');
			const [row] = await tx
				.insert(t.attempts)
				.values({
					outputId: output.id,
					practiceId: last.practiceId,
					questionIds: shuffled(missed)
				})
				.returning();
			return row;
		});
		return Response.json({ attempt: publicAttempt(attempt, []) }, { status: 201 });
	}
};

export const jobs: Handler = async ({ method, id, action }) => {
	const [job] = await db()
		.select()
		.from(t.jobs)
		.where(eq(t.jobs.id, idSchema.parse(id)));
	if (!job) error(404);
	if (!action && method === 'GET') return Response.json({ job: await publicJob(job) });
	if (action === 'cancel' && method === 'POST') {
		await db().transaction(async (tx) => {
			const [cancelled] = await tx
				.update(t.jobs)
				.set({ status: 'cancelled', progress: 'Cancelled', ...released() })
				.where(and(eq(t.jobs.id, job.id), jobIsActive))
				.returning({ id: t.jobs.id });
			if (cancelled) await settleJobTarget(tx, job, 'cancelled', 'Processing was cancelled.');
		});
		return ok();
	}
	if (!action && method === 'DELETE') {
		const removed = await db().transaction(async (tx) => {
			await lockProject(tx, job.projectId);
			const latest = job.materialId ? await latestMaterialJob(tx, job.materialId) : undefined;
			const [removed] = await tx
				.delete(t.jobs)
				.where(and(eq(t.jobs.id, job.id), jobIsInterrupted))
				.returning();
			if (!removed) error(409, 'Only interrupted jobs can be dismissed.');
			if (removed.review && removed.materialId && latest?.id === removed.id) {
				await settleJobTarget(tx, removed, 'discarded');
			}
			return removed;
		});
		if (removed.review && removed.materialId)
			await rm(reviewDirectory(removed.materialId, removed.id), { recursive: true, force: true });
		if ((JOBS_WITH_FILES as readonly string[]).includes(job.kind)) {
			const [output] = await db()
				.select({ id: t.outputs.id })
				.from(t.outputs)
				.where(eq(t.outputs.id, job.id));
			if (!output) await Promise.all([removeAudioFiles(job.id), removeOutputFiles(job.id)]);
		}
		return ok();
	}
	if (action === 'retry' && method === 'POST') {
		if (!job.review && job.status !== 'failed' && job.status !== 'cancelled')
			error(409, 'Only failed or cancelled jobs can be retried.');
		// A model Claude Code no longer offers would fail again, so the retry uses the default.
		const payload =
			typeof job.payload.modelId === 'string'
				? { ...job.payload, modelId: await offeredModel(job.payload.modelId) }
				: job.payload;
		try {
			await db().transaction(async (tx) => {
				if (job.materialId && job.kind === 'ingest') {
					await lockProject(tx, job.projectId);
					const latest = await latestMaterialJob(tx, job.materialId);
					if (latest?.id !== job.id) error(409, 'A newer job replaced this review.');
					if (latest.review) {
						await resumeReview(tx, latest, payload);
						return;
					}
				}
				const [retried] = await tx
					.update(t.jobs)
					.set({
						status: 'queued',
						payload,
						error: null,
						tries: 0,
						resetsAt: null,
						limitProvider: null,
						progress: 'Waiting to retry',
						...released()
					})
					.where(and(eq(t.jobs.id, job.id), jobIsInterrupted))
					.returning({ id: t.jobs.id });
				if (retried) await settleJobTarget(tx, job, 'retried');
			});
		} catch (cause) {
			// Only one job per source may be active; a newer one is already working on it.
			if (isUniqueViolation(cause)) error(409, 'This source is already being processed.');
			throw cause;
		}
		return accepted({ jobId: job.id });
	}
};
