import { error } from '@sveltejs/kit';
import { and, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { db, type Transaction } from '../db';
import * as t from '../db/schema';
import { settleJobTarget } from '../jobs';
import { removeAudioFiles } from '../audio';
import { dataDir } from '../config';
import { removeOutputFiles } from '../outline';
import { isMissingFile } from '../voicing';
import { idSchema } from '../../domain';

export const visibleTask = sql`not exists (select 1 from ${t.tasks} as closing where closing.moodle_opening_id = ${t.tasks.id})`;

export type Material = typeof t.materials.$inferSelect;
export type Job = typeof t.jobs.$inferSelect;

export const jobIsActive = inArray(t.jobs.status, ['queued', 'running']);
export const jobIsInterrupted = inArray(t.jobs.status, ['paused', 'failed', 'cancelled']);
/** Generation jobs keep files under their own id (speech, plans, images), which their output takes over. */
export const JOBS_WITH_FILES = ['audio', 'session', 'quiz', 'lesson'] as const;
/**
 * Removes the folders under DATA_DIR/audio and DATA_DIR/outputs that belong to no output and no
 * job, such as those of deleted audio summaries. The folders are listed before the ids are read,
 * and a job's row is written before its folder, so a new job's folder is never taken.
 */
export async function removeOrphanFiles() {
	const listed = await Promise.all(
		['audio', 'outputs'].map((folder) =>
			readdir(join(dataDir(), folder)).catch((cause) => {
				if (isMissingFile(cause)) return [];
				throw cause;
			})
		)
	);
	const ids = [...new Set(listed.flat())].filter((name) => idSchema.safeParse(name).success);
	if (!ids.length) return;
	const [outputs, jobs] = await Promise.all([
		db().select({ id: t.outputs.id }).from(t.outputs).where(inArray(t.outputs.id, ids)),
		db().select({ id: t.jobs.id }).from(t.jobs).where(inArray(t.jobs.id, ids))
	]);
	const kept = new Set([...outputs, ...jobs].map((row) => row.id));
	await Promise.all(
		ids.filter((id) => !kept.has(id)).flatMap((id) => [removeAudioFiles(id), removeOutputFiles(id)])
	);
}

export async function findProject(id: string | undefined) {
	const [row] = await db()
		.select()
		.from(t.projects)
		.where(eq(t.projects.id, idSchema.parse(id)));
	if (!row) error(404, 'Project not found.');
	return row;
}
export async function findMaterial(id: string | undefined) {
	const [row] = await db()
		.select()
		.from(t.materials)
		.where(eq(t.materials.id, idSchema.parse(id)));
	if (!row) error(404, 'Source not found.');
	return row;
}
export async function findLibraryEntry(id: string | undefined) {
	const [row] = await db()
		.select()
		.from(t.libraryEntries)
		.where(eq(t.libraryEntries.id, idSchema.parse(id)));
	if (!row) error(404, 'Library item not found.');
	return row;
}

/** Serializes job and source changes per project. Returns false when the project is gone. */
export async function lockProject(tx: Transaction, projectId: string) {
	const [locked] = await tx
		.select({ id: t.projects.id })
		.from(t.projects)
		.where(eq(t.projects.id, projectId))
		.for('update');
	return Boolean(locked);
}
export async function hasActiveJob(tx: Transaction, scope: SQL) {
	const [active] = await tx
		.select({ id: t.jobs.id })
		.from(t.jobs)
		.where(and(scope, jobIsActive))
		.limit(1);
	return Boolean(active);
}

export function isUniqueViolation(value: unknown) {
	return value && typeof value === 'object' && 'code' in value && value.code === '23505';
}
export async function latestMaterialJob(tx: Transaction, materialId: string) {
	const [latest] = await tx
		.select()
		.from(t.jobs)
		.where(eq(t.jobs.materialId, materialId))
		.orderBy(desc(t.jobs.createdAt), desc(t.jobs.id))
		.limit(1);
	return latest;
}

async function checkSourceReaders(tx: Transaction, projectId: string, id: string) {
	if (
		await hasActiveJob(
			tx,
			and(
				eq(t.jobs.projectId, projectId),
				sql`jsonb_exists(${t.jobs.payload} -> 'materialIds', ${id})`
			)!
		)
	)
		error(409, 'Wait until the jobs that use this source are finished.');
}

/** Caller holds the project lock. Both source processing and job retry enter here. */
export async function resumeReview(tx: Transaction, job: Job, payload: Job['payload']) {
	if (job.status === 'queued' || job.status === 'running') return job;
	if (!job.review || !job.materialId || job.status === 'succeeded')
		error(409, 'This review cannot be resumed.');
	await checkSourceReaders(tx, job.projectId, job.materialId);
	const [queued] = await tx
		.update(t.jobs)
		.set({
			status: 'queued',
			progress: 'Waiting to resume',
			resetsAt: null,
			limitProvider: null,
			error: null,
			tries: 0,
			payload,
			leaseOwner: null,
			leaseUntil: null,
			updatedAt: new Date()
		})
		.where(and(eq(t.jobs.id, job.id), jobIsInterrupted))
		.returning();
	if (!queued) error(409, 'This review has already changed.');
	await settleJobTarget(tx, job, 'retried');
	return queued;
}

/**
 * Moves a source to `processing` and queues its job, but only from one of the `from` statuses.
 * Returns the already active job when a concurrent request won, or nothing when the source moved on.
 */
export async function enqueueMaterialJob(
	source: Material,
	from: Material['status'][],
	kind: 'ingest' | 'recover',
	payload: Record<string, unknown>
) {
	try {
		return await db().transaction(async (tx) => {
			await lockProject(tx, source.projectId);
			if (kind === 'ingest') {
				const latest = await latestMaterialJob(tx, source.id);
				if (latest?.review && latest.status !== 'succeeded')
					return resumeReview(tx, latest, { ...latest.payload, modelId: payload.modelId });
			}
			await checkSourceReaders(tx, source.projectId, source.id);
			const [changed] = await tx
				.update(t.materials)
				.set({ status: 'processing', updatedAt: new Date() })
				.where(and(eq(t.materials.id, source.id), inArray(t.materials.status, from)))
				.returning();
			if (!changed) return undefined;
			const [job] = await tx
				.insert(t.jobs)
				.values({
					projectId: source.projectId,
					materialId: source.id,
					kind,
					queue: 'background',
					// An extraction that exists stays valid until the new one is saved.
					payload:
						source.status === 'ready' || source.status === 'partial'
							? { ...payload, previous: { status: source.status, notes: source.notes } }
							: payload
				})
				.returning();
			return job;
		});
	} catch (cause) {
		if (!isUniqueViolation(cause)) throw cause;
		const [active] = await db()
			.select()
			.from(t.jobs)
			.where(and(eq(t.jobs.materialId, source.id), jobIsActive))
			.limit(1);
		if (active) return active;
		throw cause;
	}
}
