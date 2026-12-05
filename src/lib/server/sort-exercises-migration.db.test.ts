import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { closeDatabase, db } from './db';
import { jobs, materials, outputs, projects, sourceChunks } from './db/schema';
import { useTestDatabase } from './testing';

describe.skipIf(!process.env.TEST_DATABASE_URL)('Exercise sorting migration', () => {
	it('gives stored snapshots no exercises and queues a sort for each source with exercises', async () => {
		const environment = await useTestDatabase('sort-exercises');
		const statements = (await readFile('drizzle/0030_sort_exercises.sql', 'utf8')).split(
			'--> statement-breakpoint'
		);
		const [project] = await db().insert(projects).values({ name: 'Business' }).returning();
		const source = (name: string, status: 'ready' | 'partial') => ({
			projectId: project.id,
			name,
			filename: `${name}.pdf`,
			mimeType: 'application/pdf',
			kind: 'file' as const,
			status,
			notes: `${name} notes`
		});
		try {
			const [script, notes, busy] = await db()
				.insert(materials)
				.values([source('Script', 'partial'), source('Notes', 'ready'), source('Busy', 'ready')])
				.returning();
			const chunk = (materialId: string, kind: 'text' | 'exercise' | 'solution') => ({
				materialId,
				ordinal: 0,
				locator: 'page:1',
				kind,
				text: 'Text'
			});
			await db()
				.insert(sourceChunks)
				.values([
					chunk(script.id, 'exercise'),
					chunk(notes.id, 'text'),
					chunk(busy.id, 'solution')
				]);
			const [active] = await db()
				.insert(jobs)
				.values({ projectId: project.id, materialId: busy.id, kind: 'ingest', queue: 'background' })
				.returning();
			const snapshot = [{ id: script.id, name: 'Script', chunks: [], figures: [] }];
			await db()
				.insert(outputs)
				.values({
					projectId: project.id,
					kind: 'summary',
					title: 'Overview',
					content: '',
					materialIds: [script.id],
					sourceSnapshot: snapshot as never,
					modelId: 'default'
				});
			const [quiz] = await db()
				.insert(jobs)
				.values({
					projectId: project.id,
					kind: 'quiz',
					queue: 'background',
					status: 'failed',
					payload: { modelId: 'default', snapshot }
				})
				.returning();

			for (const statement of statements) await db().execute(sql.raw(statement));

			const [output] = await db().select().from(outputs).where(eq(outputs.projectId, project.id));
			expect(output.sourceSnapshot).toEqual([{ ...snapshot[0], exercises: [] }]);
			const [failed] = await db().select().from(jobs).where(eq(jobs.id, quiz.id));
			expect(failed.payload).toEqual({
				modelId: 'default',
				snapshot: [{ ...snapshot[0], exercises: [] }]
			});
			const sorting = await db().select().from(jobs).where(eq(jobs.materialId, script.id));
			expect(sorting).toMatchObject([
				{
					kind: 'ingest',
					queue: 'background',
					status: 'queued',
					payload: { sortOnly: true, previous: { status: 'partial', notes: 'Script notes' } }
				}
			]);
			const statuses = await db()
				.select({ id: materials.id, status: materials.status })
				.from(materials)
				.where(eq(materials.projectId, project.id));
			expect(Object.fromEntries(statuses.map((row) => [row.id, row.status]))).toEqual({
				[script.id]: 'processing',
				[notes.id]: 'ready',
				[busy.id]: 'ready'
			});
			// A source with an active job and one without exercises get no sort.
			expect(await db().select().from(jobs).where(eq(jobs.materialId, notes.id))).toEqual([]);
			expect(
				(await db().select().from(jobs).where(eq(jobs.materialId, busy.id))).map((job) => job.id)
			).toEqual([active.id]);
		} finally {
			await db().delete(projects).where(eq(projects.id, project.id));
			await closeDatabase();
			await environment.restore();
		}
	});
});
