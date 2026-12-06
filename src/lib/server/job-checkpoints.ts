import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { asc, eq, inArray, and, sql } from 'drizzle-orm';
import { z } from 'zod';
import { audioScriptSchema, studyPlanSchema, type AudioStyle, type JobCheckpoint } from '../domain';
import { db } from './db';
import * as t from './db/schema';
import { audioDir } from './audio';
import { lessonBatchSchema, wantedIllustrations } from './lesson';
import { outputDir, planPath, readPlan, sectionBatches, sectionsIn, type Plan } from './outline';
import { audioTurnKey, isMissingFile, manifestPath, readManifest, studyClips } from './voicing';

type Job = Pick<
	typeof t.jobs.$inferSelect,
	'id' | 'kind' | 'review' | 'payload' | 'status' | 'materialId' | 'outputId'
>;
type FileUnits = {
	unit: 'clips' | 'illustrations';
	directory: string;
	names: string[];
	recorded?: Set<string>;
};
type FileSummary = JobCheckpoint | FileUnits;

// Plans and manifests are replaced by atomic rename. Retain only their counts and expected
// filenames, and check the directory separately because files can change without a plan write.
const summaries = new Map<string, { version: string; summary: FileSummary }>();
async function cachedSummary(path: string, load: () => Promise<FileSummary | undefined>) {
	const file = await stat(path, { bigint: true, throwIfNoEntry: false });
	if (!file) {
		summaries.delete(path);
		return;
	}
	const version = `${file.ino}:${file.mtimeNs}:${file.size}`;
	const cached = summaries.get(path);
	if (cached?.version === version) return cached.summary;
	const summary = await load();
	if (summary) {
		if (summaries.size >= 128) summaries.delete(summaries.keys().next().value!);
		summaries.set(path, { version, summary });
	}
	return summary;
}

function ordered(unit: JobCheckpoint['unit'], saved: number, total: number): JobCheckpoint {
	return { unit, saved, total, next: saved < total ? saved + 1 : null };
}
function counted(unit: JobCheckpoint['unit'], present: boolean[]): JobCheckpoint {
	const first = present.indexOf(false);
	return {
		unit,
		saved: present.filter(Boolean).length,
		total: present.length,
		next: first < 0 ? null : first + 1
	};
}
async function fileCounts(summary: FileSummary | undefined) {
	if (!summary || !('names' in summary)) return summary;
	const entries = await readdir(summary.directory, { withFileTypes: true }).catch((error) => {
		if (isMissingFile(error)) return [];
		throw error;
	});
	const files = new Set(entries.filter((entry) => entry.isFile()).map((entry) => entry.name));
	return counted(
		summary.unit,
		summary.names.map(
			(name) => files.has(name) && (!summary.recorded || summary.recorded.has(name))
		)
	);
}

/** The sections a staged job has written so far, by its plan, and the batch it writes next. */
function writtenSections({ outline, batches }: Plan<unknown>): JobCheckpoint | undefined {
	if (!outline) return;
	const all = sectionBatches(outline);
	const point = ordered('sections', sectionsIn(all, batches.length), sectionsIn(all, all.length));
	const last = sectionsIn(all, batches.length + 1);
	return point.next !== null && last > point.next ? { ...point, last } : point;
}
const outlined = (job: Job) =>
	cachedSummary(planPath(job.id), async () => writtenSections(await readPlan(job.id, z.unknown())));
async function creationFiles(job: Job): Promise<FileSummary | undefined> {
	if (job.kind === 'quiz') return outlined(job);
	if (job.kind === 'lesson') {
		return cachedSummary(planPath(job.id), async () => {
			const plan = await readPlan(job.id, lessonBatchSchema);
			const sections = writtenSections(plan);
			if (!plan.outline || sections?.next !== null) return sections;
			const names = wantedIllustrations(plan.outline, plan.batches).map((image) => image.id);
			if (!names.length) return sections;
			return { unit: 'illustrations', directory: join(outputDir(job.id), 'images'), names };
		});
	}
	// Audio summaries and study sessions are outlined and written first, then voiced.
	const directory = audioDir(job.id);
	const voicing = await stat(manifestPath(directory)).then(
		() => true,
		() => false
	);
	if (!voicing) return outlined(job);
	return cachedSummary(manifestPath(directory), async () => {
		let keys: string[];
		let requestIds: Record<string, string>;
		const extension = job.kind === 'session' ? '.pcm' : '.mp3';
		if (job.kind === 'session') {
			const manifest = await readManifest(directory, studyPlanSchema);
			if (!manifest) return;
			keys = studyClips(manifest.script, '').map((clip) => clip.key);
			requestIds = manifest.requestIds;
		} else {
			const manifest = await readManifest(
				directory,
				audioScriptSchema(job.payload.audioStyle as AudioStyle)
			);
			if (!manifest) return;
			keys = manifest.script.turns.map((_, i) => audioTurnKey(i));
			requestIds = manifest.requestIds;
		}
		return {
			unit: 'clips',
			directory: join(directory, 'parts'),
			names: keys.map((key) => key + extension),
			recorded: new Set(Object.keys(requestIds).map((key) => key + extension))
		};
	});
}

export async function jobCheckpoint(job: Job): Promise<JobCheckpoint | undefined> {
	if (job.status === 'succeeded') return;
	if (job.review) return ordered(job.review.unit, job.review.saved, job.review.total);
	switch (job.kind) {
		case 'lesson':
		case 'quiz':
		case 'session':
		case 'audio':
			return fileCounts(await creationFiles(job));
		case 'recover': {
			if (!job.materialId) return;
			const segments = await db()
				.select({ status: t.recordingSegments.status })
				.from(t.recordingSegments)
				.where(
					and(
						eq(t.recordingSegments.materialId, job.materialId),
						inArray(t.recordingSegments.status, ['interrupted', 'recovered'])
					)
				)
				.orderBy(asc(t.recordingSegments.startSample));
			return counted(
				'segments',
				segments.map((segment) => segment.status === 'recovered')
			);
		}
		case 'explain': {
			if (!job.outputId) return;
			// Migration-only: the questions whose new explanation is saved in the payload.
			const [output] = await db()
				.select({
					ids: sql<string[] | null>`coalesce(
						jsonb_path_query_array(${t.outputs.lesson}, '$.lesson.chapters[*].parts[*].sections[*].questions[*].id'),
						jsonb_path_query_array(${t.outputs.quiz}, '$.chapters[*].parts[*].questions[*].id')
					)`
				})
				.from(t.outputs)
				.where(eq(t.outputs.id, job.outputId));
			if (!output?.ids?.length) return;
			const explained = (job.payload.explained ?? {}) as Record<string, unknown>;
			return counted(
				'questions',
				output.ids.map((id) => id in explained)
			);
		}
		case 'voice': {
			if (!job.outputId) return;
			// Only select the beat IDs used by the voicing worker.
			const [lesson] = await db()
				.select({
					keys: sql<
						string[]
					>`jsonb_path_query_array(${t.outputs.lesson}, '$.lesson.chapters[*].parts[*].sections[*].beats[*].id')`
				})
				.from(t.outputs)
				.where(eq(t.outputs.id, job.outputId));
			if (!lesson?.keys?.length) return;
			return fileCounts({
				unit: 'clips',
				directory: join(outputDir(job.outputId), 'clips'),
				names: lesson.keys.map((key) => key + '.mp3')
			});
		}
	}
}
