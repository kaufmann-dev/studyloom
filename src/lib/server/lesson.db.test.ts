import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { lessonSchema, type LessonInfo } from '../domain';
import { db, closeDatabase } from './db';
import { answers, jobs, outputs, projects } from './db/schema';
import { speakAligned } from './elevenlabs';
import { runJob } from './jobs';
import { ensureClip } from './lesson-voice';
import { outputDir } from './outline';
import { callApi, useTestDatabase } from './testing';

vi.mock('./elevenlabs', () => ({ speakAligned: vi.fn() }));

const citation = { materialId: '6f1c2d3e-4a5b-4c6d-8e7f-0a1b2c3d4e5f', locator: 'page:1' };
const beat = { id: 'c01s01b1', narration: 'One.', slide: { kind: 'content', markdown: 'Point' } };
const section = {
	id: 'c01s01',
	title: 'Costs',
	beats: [beat],
	questions: [],
	citations: [citation]
};
const info: LessonInfo = {
	lesson: lessonSchema.parse({
		title: 'Costs',
		chapters: [
			{ id: 'c01', title: 'Costs', parts: [{ id: 'c01p01', title: 'Costs', sections: [section] }] }
		]
	}),
	voice: {
		voiceId: 'voice1',
		voiceName: 'Rachel',
		speechModelId: 'flash',
		speechModelName: 'Flash',
		mode: 'all'
	},
	illustrations: false
};

describe.skipIf(!process.env.TEST_DATABASE_URL)('Lessons', () => {
	it('survives restarts and leaves nothing behind for a changed voice or deleted answers', async () => {
		const environment = await useTestDatabase('lesson');
		vi.stubEnv('ORIGIN', 'https://studyloom.test');
		const [project] = await db().insert(projects).values({ name: 'Lesson' }).returning();
		try {
			const [output] = await db()
				.insert(outputs)
				.values({
					projectId: project.id,
					kind: 'lesson',
					title: 'Costs',
					content: '',
					materialIds: [],
					sourceSnapshot: [],
					modelId: 'default',
					lesson: info
				})
				.returning();
			const [answer] = await db()
				.insert(answers)
				.values({
					outputId: output.id,
					questionId: 'q1',
					values: {},
					result: { questionId: 'q1', score: 0, state: 'pending', fields: [] },
					status: 'failed'
				})
				.returning();
			const own = { projectId: project.id, outputId: output.id };
			const [voicing] = await db()
				.insert(jobs)
				.values([
					{ ...own, kind: 'voice', queue: 'speech', status: 'running', leaseOwner: 'w', tries: 1 },
					{ ...own, kind: 'grade', queue: 'interactive', status: 'failed', answerId: answer.id }
				])
				.returning();
			const left = async () =>
				(await db().select({ kind: jobs.kind }).from(jobs).where(eq(jobs.outputId, output.id))).map(
					(job) => job.kind
				);

			// A planned restart puts the job back without counting it as a failed try.
			await runJob(voicing, AbortSignal.abort());
			const [waiting] = await db().select().from(jobs).where(eq(jobs.id, voicing.id));
			expect(waiting).toMatchObject({ status: 'queued', tries: 0 });

			// The voice is turned off while a clip is being voiced.
			vi.mocked(speakAligned).mockImplementation(async ({ text }) => {
				await callApi(`/api/outputs/${output.id}/voice`, { method: 'DELETE' });
				return {
					audio: Buffer.alloc(16_000),
					requestId: 'r1',
					alignment: { characters: text, startsMs: [...text].map((_, i) => i * 50) }
				};
			});
			await expect(ensureClip(output, beat.id)).rejects.toMatchObject({ status: 409 });
			await expect(access(join(outputDir(output.id), 'clips', `${beat.id}.mp3`))).rejects.toThrow();
			expect(await left()).toEqual(['grade']);

			await callApi(`/api/outputs/${output.id}/answers`, { method: 'DELETE' });
			expect(await left()).toEqual([]);
		} finally {
			await db().delete(projects).where(eq(projects.id, project.id));
			await closeDatabase();
			await environment.restore();
		}
	});
});
