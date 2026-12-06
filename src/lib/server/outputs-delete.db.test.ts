import { describe, expect, it, vi } from 'vitest';
import { access, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { db, closeDatabase } from './db';
import { attempts, jobs, outputs, projects } from './db/schema';
import { audioDir } from './audio';
import { outputDir } from './outline';
import { callApi, useTestDatabase } from './testing';

vi.mock('./claude', async (importOriginal) => ({
	...(await importOriginal<typeof import('./claude')>()),
	offeredModel: vi.fn(async (modelId: string) => modelId)
}));

const exists = (path: string) =>
	access(path).then(
		() => true,
		() => false
	);

describe.skipIf(!process.env.TEST_DATABASE_URL)('Deleting a study tool', () => {
	it('removes it with its jobs, attempts and files, but not while a job of it runs', async () => {
		const test = await useTestDatabase('delete-output');
		const [project] = await db().insert(projects).values({ name: 'Economics' }).returning();
		try {
			const [made] = await db()
				.insert(jobs)
				.values({ projectId: project.id, kind: 'quiz', queue: 'interactive', status: 'succeeded' })
				.returning();
			await db()
				.insert(outputs)
				.values({
					id: made.id,
					projectId: project.id,
					kind: 'quiz',
					title: 'Exercises',
					content: '',
					materialIds: [],
					sourceSnapshot: [],
					modelId: 'default',
					quiz: {
						title: 'Exercises',
						chapters: [
							{
								id: 'c01',
								title: 'Costs',
								parts: [
									{
										id: 'c01p01',
										title: 'Costs',
										questions: [
											{
												id: 'c01p01q01',
												body: 'Why? {{why}}',
												fields: [
													{
														id: 'why',
														type: 'essay',
														points: 1,
														modelAnswer: 'Because.',
														rubric: ''
													}
												],
												explanation: 'Because.',
												citations: [
													{ materialId: '6f1c2d3e-4a5b-4c6d-8e7f-0a1b2c3d4e5f', locator: 'page:1' }
												]
											}
										]
									}
								]
							}
						],
						images: []
					}
				});
			const [attempt] = await db()
				.insert(attempts)
				.values({ outputId: made.id, partId: 'c01p01' })
				.returning();
			// A written answer queues its grading job, as the quiz does.
			const answered = await callApi(`/api/outputs/${made.id}/answers`, {
				body: { attemptId: attempt.id, questionId: 'c01p01q01', values: { why: 'It costs.' } }
			});
			const { jobId } = (await answered.json()) as { jobId: string };
			const [grading] = await db().select().from(jobs).where(eq(jobs.id, jobId));
			expect(grading).toMatchObject({ kind: 'grade', status: 'queued' });
			await mkdir(join(outputDir(made.id), 'images'), { recursive: true });
			await writeFile(join(outputDir(made.id), 'images', 'a.png'), 'x');
			await mkdir(audioDir(made.id), { recursive: true });

			const refused = await callApi(`/api/outputs/${made.id}`, { method: 'DELETE' }).catch(
				(cause) => cause
			);
			expect(refused).toMatchObject({ status: 409 });

			await db().update(jobs).set({ status: 'failed' }).where(eq(jobs.id, grading.id));
			expect((await callApi(`/api/outputs/${made.id}`, { method: 'DELETE' })).status).toBe(200);
			expect(await db().select().from(outputs).where(eq(outputs.id, made.id))).toEqual([]);
			expect(await db().select().from(attempts).where(eq(attempts.outputId, made.id))).toEqual([]);
			expect(await db().select().from(jobs).where(eq(jobs.projectId, project.id))).toEqual([]);
			expect(await exists(outputDir(made.id))).toBe(false);
			expect(await exists(audioDir(made.id))).toBe(false);
		} finally {
			await db().delete(projects).where(eq(projects.id, project.id));
			await closeDatabase();
			await test.restore();
		}
	});
});
