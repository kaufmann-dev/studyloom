import { error } from '@sveltejs/kit';
import { and, asc, count, desc, eq, inArray, isNotNull, ne, or, like, min, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { db, type Transaction } from '../db';
import * as t from '../db/schema';
import {
	asksSourceExercises,
	chatInput,
	generationInput,
	materialUploadInput,
	MAX_TEXT_SOURCE_CHARS,
	pastedTextInput,
	processInput,
	projectInput,
	quizSchema,
	recordingInput,
	UPLOAD_CHUNK_SIZE,
	webSourceInput,
	type AudioVoice,
	type ExerciseSetCount,
	type Snapshot
} from '../../domain';
import { ClientError, safeError, uploadLimit } from '../config';
import { removeAudioFiles } from '../audio';
import { speechCatalog } from '../elevenlabs';
import { requireIllustrations } from '../gemini';
import { sourceSnapshot } from '../jobs';
import { removeOutputFiles, sourceExercises, studyMaterial } from '../outline';
import { quizBase } from '../quiz-model';
import { validateModel } from '../claude';
import { addPastedText, addWebSource } from '../sources';
import { removeMaterialFiles } from '../storage';
import { accepted, created, ok, readJson, type Handler } from './http';
import { JOBS_WITH_FILES, findProject, hasActiveJob, lockProject } from './queries';
import { publicJob } from './study';

type ProjectRow = typeof t.projects.$inferSelect;

const cleaned = (input: z.infer<typeof projectInput>) => ({
	name: input.name.trim(),
	description: input.description.trim()
});

/** Attaches each project's lecturers, in the order the user listed them. */
async function withLecturers<P extends ProjectRow>(rows: P[]) {
	const lecturers = rows.length
		? await db()
				.select({
					projectId: t.projectLecturers.projectId,
					id: t.libraryEntries.id,
					name: t.libraryEntries.name
				})
				.from(t.projectLecturers)
				.innerJoin(t.libraryEntries, eq(t.libraryEntries.id, t.projectLecturers.contactId))
				.where(
					inArray(
						t.projectLecturers.projectId,
						rows.map((row) => row.id)
					)
				)
				.orderBy(asc(t.projectLecturers.position))
		: [];
	return rows.map((row) => ({
		...row,
		lecturers: lecturers
			.filter((lecturer) => lecturer.projectId === row.id)
			.map(({ id, name }) => ({ id, name }))
	}));
}
/** Replaces a project's lecturers; every id must be a Library contact marked as lecturer. */
async function setLecturers(tx: Transaction, projectId: string, contactIds: string[]) {
	if (contactIds.length) {
		const contacts = await tx
			.select({ id: t.libraryEntries.id })
			.from(t.libraryEntries)
			.where(
				and(
					inArray(t.libraryEntries.id, contactIds),
					eq(t.libraryEntries.kind, 'contact'),
					eq(t.libraryEntries.lecturer, true)
				)
			);
		if (contacts.length !== contactIds.length)
			throw new ClientError(400, 'Choose contacts marked as lecturers in the Library.');
	}
	await tx.delete(t.projectLecturers).where(eq(t.projectLecturers.projectId, projectId));
	if (contactIds.length)
		await tx
			.insert(t.projectLecturers)
			.values(contactIds.map((contactId, position) => ({ projectId, contactId, position })));
}

export const listProjects = async () =>
	withLecturers(await db().select().from(t.projects).orderBy(desc(t.projects.updatedAt)));
export async function createProject(input: z.infer<typeof projectInput>) {
	const project = await db().transaction(async (tx) => {
		const [project] = await tx.insert(t.projects).values(cleaned(input)).returning();
		await setLecturers(tx, project.id, input.lecturerIds);
		return project;
	});
	const [result] = await withLecturers([project]);
	return result;
}
/** A project with its sources, conversations, generated outputs and recent jobs. */
export async function projectWorkspace(rawId: string | undefined) {
	const [project] = await withLecturers([await findProject(rawId)]);
	const id = project.id;
	const inProject = eq(t.materials.projectId, id);
	const [materials, conversations, outputs, jobs, chunkCounts, exerciseCounts, figureCounts] =
		await Promise.all([
			db().select().from(t.materials).where(inProject).orderBy(desc(t.materials.createdAt)),
			db()
				.select()
				.from(t.conversations)
				.where(eq(t.conversations.projectId, id))
				.orderBy(desc(t.conversations.updatedAt)),
			// Lists need no content; a whole output comes from its own endpoint.
			db()
				.select({
					id: t.outputs.id,
					projectId: t.outputs.projectId,
					kind: t.outputs.kind,
					title: t.outputs.title,
					materialIds: t.outputs.materialIds,
					createdAt: t.outputs.createdAt
				})
				.from(t.outputs)
				.where(eq(t.outputs.projectId, id))
				.orderBy(desc(t.outputs.createdAt)),
			db()
				.select()
				.from(t.jobs)
				.where(
					and(
						eq(t.jobs.projectId, id),
						or(
							inArray(
								t.jobs.id,
								db()
									.select({ id: t.jobs.id })
									.from(t.jobs)
									.where(eq(t.jobs.projectId, id))
									.orderBy(desc(t.jobs.createdAt))
									.limit(100)
							),
							and(isNotNull(t.jobs.review), ne(t.jobs.status, 'succeeded'))
						)
					)
				)
				.orderBy(desc(t.jobs.createdAt)),
			db()
				.select({ materialId: t.sourceChunks.materialId, total: count() })
				.from(t.sourceChunks)
				.innerJoin(t.materials, eq(t.materials.id, t.sourceChunks.materialId))
				.where(inProject)
				.groupBy(t.sourceChunks.materialId),
			db()
				.select({
					materialId: t.sourceExercises.materialId,
					name: t.sourceExercises.exerciseSet,
					total: count()
				})
				.from(t.sourceExercises)
				.innerJoin(t.materials, eq(t.materials.id, t.sourceExercises.materialId))
				.where(inProject)
				.groupBy(t.sourceExercises.materialId, t.sourceExercises.exerciseSet)
				.orderBy(min(t.sourceExercises.ordinal)),
			db()
				.select({ materialId: t.assets.materialId, total: count() })
				.from(t.assets)
				.innerJoin(t.materials, eq(t.materials.id, t.assets.materialId))
				.where(and(inProject, like(t.assets.mimeType, 'image/%')))
				.groupBy(t.assets.materialId)
		]);
	const totals = (rows: { materialId: string; total: number }[]) =>
		new Map(rows.map((row) => [row.materialId, row.total]));
	const chunks = totals(chunkCounts);
	const figures = totals(figureCounts);
	const exerciseSets = new Map<string, ExerciseSetCount[]>();
	for (const { materialId, name, total } of exerciseCounts)
		exerciseSets.set(materialId, [
			...(exerciseSets.get(materialId) ?? []),
			{ name, exercises: total }
		]);
	return {
		project,
		materials: materials.map((material) => ({
			...material,
			counts: {
				chunks: chunks.get(material.id) ?? 0,
				figures: figures.get(material.id) ?? 0,
				exerciseSets: exerciseSets.get(material.id) ?? []
			}
		})),
		conversations,
		outputs,
		jobs: await Promise.all(jobs.map(publicJob))
	};
}

/** The chosen ElevenLabs voices and speech model, checked against what the account offers. */
async function audioChoice(input: z.infer<typeof generationInput>) {
	const dialogue = input.audioStyle === 'dialogue';
	if (!input.voiceId || !input.speechModelId || (dialogue && !input.learnerVoiceId))
		throw new ClientError(400, 'Choose a voice and a speech model.');
	if (dialogue && input.voiceId === input.learnerVoiceId)
		throw new ClientError(400, 'Choose two different voices.');
	const { voices, models } = await speechCatalog();
	const voice = (speaker: AudioVoice['speaker'], voiceId: string): AudioVoice => {
		const found = voices.find((v) => v.voiceId === voiceId);
		if (!found) throw new ClientError(409, 'This voice is no longer available. Reload the page.');
		return { speaker, voiceId, voiceName: found.name };
	};
	const model = models.find((m) => m.modelId === input.speechModelId);
	if (!model)
		throw new ClientError(409, 'This speech model is no longer available. Reload the page.');
	return {
		voices: dialogue
			? [voice('tutor', input.voiceId), voice('learner', input.learnerVoiceId)]
			: [voice('narrator', input.voiceId)],
		speechModelName: model.name
	};
}

/**
 * The quiz a new quiz is modeled on, frozen for its job together with what the quizzes already
 * modeled on it asked.
 */
async function baseOf(projectId: string, quizId: string, snapshot: Snapshot) {
	const quizzes = and(eq(t.outputs.projectId, projectId), eq(t.outputs.kind, 'quiz'));
	const [row] = await db()
		.select({ id: t.outputs.id, title: t.outputs.title, quiz: t.outputs.quiz })
		.from(t.outputs)
		.where(and(quizzes, eq(t.outputs.id, quizId)));
	if (!row?.quiz) error(404, 'The base quiz was not found.');
	const earlier = await db()
		.select({ quiz: t.outputs.quiz })
		.from(t.outputs)
		.where(and(quizzes, sql`${t.outputs.options}->>'baseQuizId' = ${quizId}`))
		.orderBy(asc(t.outputs.createdAt));
	return quizBase(
		{ id: row.id, title: row.title, quiz: quizSchema.parse(row.quiz) },
		earlier.map((item) => quizSchema.parse(item.quiz)),
		snapshot
	);
}
export const projects: Handler = async ({ event, method, id: rawId, action }) => {
	if (!rawId && method === 'GET') return Response.json({ projects: await listProjects() });
	if (!rawId && method === 'POST')
		return created({ project: await createProject(projectInput.parse(await readJson(event))) });

	if (!action && method === 'GET') return Response.json(await projectWorkspace(rawId));
	const project = await findProject(rawId);
	const id = project.id;
	if (!action && method === 'PATCH') {
		const input = projectInput.parse(await readJson(event));
		const updated = await db().transaction(async (tx) => {
			if (!(await lockProject(tx, id))) error(404, 'Project not found.');
			const [updated] = await tx
				.update(t.projects)
				.set({ ...cleaned(input), updatedAt: new Date() })
				.where(eq(t.projects.id, id))
				.returning();
			await setLecturers(tx, id, input.lecturerIds);
			return updated;
		});
		const [project] = await withLecturers([updated]);
		return Response.json({ project });
	}
	if (!action && method === 'DELETE') {
		const files = await db().transaction(async (tx) => {
			if (!(await lockProject(tx, id))) error(404, 'Project not found.');
			if (await hasActiveJob(tx, eq(t.jobs.projectId, id)))
				error(409, 'Cancel active jobs before deleting.');
			const [recording] = await tx
				.select({ id: t.materials.id })
				.from(t.materials)
				.where(
					and(eq(t.materials.projectId, id), inArray(t.materials.status, ['recording', 'paused']))
				)
				.limit(1);
			if (recording) error(409, 'Save or stop recording before deleting.');
			const sources = await tx
				.select({ id: t.materials.id })
				.from(t.materials)
				.where(eq(t.materials.projectId, id));
			const generated = await tx
				.select({ id: t.jobs.id })
				.from(t.jobs)
				.where(and(eq(t.jobs.projectId, id), inArray(t.jobs.kind, [...JOBS_WITH_FILES])));
			await tx.delete(t.projects).where(eq(t.projects.id, id));
			return { sources, generated };
		});
		for (const result of await Promise.allSettled([
			...files.sources.map((source) => removeMaterialFiles(source.id)),
			...files.generated.flatMap((job) => [removeAudioFiles(job.id), removeOutputFiles(job.id)])
		]))
			if (result.status === 'rejected')
				console.error('Project file cleanup failed:', safeError(result.reason));
		return ok();
	}
	if (action === 'uploads' && method === 'POST') {
		const input = materialUploadInput
			.extend({ size: materialUploadInput.shape.size.max(...uploadLimit()) })
			.parse(await readJson(event));
		const [source] = await db()
			.insert(t.materials)
			.values({ ...input, name: input.filename, projectId: id, kind: 'file', status: 'uploading' })
			.returning();
		return created({ materialId: source.id, chunkSize: UPLOAD_CHUNK_SIZE });
	}
	if (action === 'text-sources' && method === 'POST') {
		// Up to four bytes a character, so the longest text the form accepts fits in any script.
		const input = pastedTextInput.parse(await readJson(event, 4 * MAX_TEXT_SOURCE_CHARS));
		const { material } = await addPastedText(id, input);
		return created({ materialId: material.id });
	}
	if (action === 'web-sources' && method === 'POST') {
		const input = webSourceInput.extend(processInput.shape).parse(await readJson(event));
		const { material, job } = await addWebSource(id, input);
		return accepted({ materialId: material.id, jobId: job?.id });
	}
	if (action === 'recordings' && method === 'POST') {
		const input = recordingInput.parse(await readJson(event));
		const [source] = await db()
			.insert(t.materials)
			.values({
				name: input.name,
				filename: input.name + '.wav',
				mimeType: 'audio/wav',
				projectId: id,
				kind: 'recording',
				status: 'paused',
				notes: `Captured from ${input.source}.`
			})
			.returning();
		return created({ materialId: source.id });
	}
	if (action === 'generate' && method === 'POST') {
		const input = generationInput.parse(await readJson(event));
		await validateModel(input.modelId);
		// A lesson is spoken only if a voice was asked for; its speech is always one narrator.
		const spoken =
			input.kind === 'audio' ||
			input.kind === 'session' ||
			(input.kind === 'lesson' && input.voiceMode !== 'off');
		const speech = spoken
			? await audioChoice(input.kind === 'audio' ? input : { ...input, audioStyle: 'narration' })
			: {};
		if (input.kind === 'lesson' && input.illustrations) requireIllustrations();
		if (input.questionSource === 'sources' && input.kind !== 'quiz')
			throw new ClientError(400, "Only a quiz can ask nothing but your sources' exercises.");
		const modeled = input.questionSource === 'modeled';
		if (modeled && input.kind !== 'quiz')
			throw new ClientError(400, 'Only a quiz can be modeled on another quiz.');
		if (modeled && !input.baseQuizId) throw new ClientError(400, 'Choose a base quiz.');
		const sources = await sourceSnapshot(id, input.materialIds);
		const asksExercises =
			(input.kind === 'quiz' || input.kind === 'lesson') &&
			asksSourceExercises(input.questionSource);
		const sets = new Set(sources.flatMap((source) => source.exercises.map((e) => e.set)));
		if (asksExercises && sets.size) {
			const unknown = input.exerciseSets.find((name) => !sets.has(name));
			if (unknown) throw new ClientError(400, `The selected sources have no set ${unknown}.`);
			if (!input.exerciseSets.length)
				throw new ClientError(400, 'Choose at least one set of exercises.');
		}
		const snapshot =
			input.kind === 'quiz' || input.kind === 'lesson'
				? studyMaterial(sources, {
						exercises: asksExercises,
						sets: input.exerciseSets,
						figures: input.sourceFigures
					})
				: sources;
		if (snapshot.every((source) => !source.chunks.length))
			throw new ClientError(
				400,
				modeled
					? 'The selected sources hold only exercises. Select the sources that teach their content.'
					: 'The selected sources hold only exercises. Choose questions that include them.'
			);
		if (input.questionSource === 'sources' && !sourceExercises(snapshot).length)
			throw new ClientError(400, 'The selected sources contain no exercises.');
		const base = modeled ? await baseOf(id, input.baseQuizId, snapshot) : undefined;
		const job = await db().transaction(async (tx) => {
			if (!(await lockProject(tx, id))) error(404, 'Project not found.');
			const [job] = await tx
				.insert(t.jobs)
				.values({
					projectId: id,
					kind: input.kind,
					queue: 'background',
					payload: {
						...input,
						...speech,
						exerciseSets: asksExercises && sets.size ? input.exerciseSets : [],
						snapshot,
						...(base && { base })
					}
				})
				.returning();
			return job;
		});
		return accepted({ jobId: job.id });
	}
	if (action === 'chat' && method === 'POST') {
		const input = chatInput.parse(await readJson(event));
		await validateModel(input.modelId);
		const snapshot = await sourceSnapshot(id, input.materialIds);
		const selection = { materialIds: input.materialIds, modelId: input.modelId };
		const { job, conversationId } = await db().transaction(async (tx) => {
			await lockProject(tx, id);
			let conversationId = input.conversationId;
			if (conversationId) {
				const [conversation] = await tx
					.select()
					.from(t.conversations)
					.where(and(eq(t.conversations.id, conversationId), eq(t.conversations.projectId, id)))
					.for('update');
				if (!conversation) error(404, 'Conversation not found.');
				if (await hasActiveJob(tx, eq(t.jobs.conversationId, conversationId)))
					error(409, 'Wait for the current answer or cancel it.');
				await tx
					.update(t.conversations)
					.set({ ...selection, updatedAt: new Date() })
					.where(eq(t.conversations.id, conversationId));
			} else {
				const [conversation] = await tx
					.insert(t.conversations)
					.values({ projectId: id, title: input.message.trim().slice(0, 120), ...selection })
					.returning();
				conversationId = conversation.id;
			}
			await tx.insert(t.messages).values({ conversationId, role: 'user', content: input.message });
			const [job] = await tx
				.insert(t.jobs)
				.values({
					projectId: id,
					kind: 'chat',
					queue: 'interactive',
					conversationId,
					payload: { ...input, snapshot }
				})
				.returning();
			return { job, conversationId };
		});
		return accepted({ jobId: job.id, conversationId });
	}
};
