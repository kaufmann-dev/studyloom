import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { access, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { closeDatabase, db } from '../db';
import { jobs, outputs, projects } from '../db/schema';
import { useTestDatabase } from '../testing';
import { removeOrphanFiles } from './queries';

const exists = (path: string) =>
	access(path).then(
		() => true,
		() => false
	);

describe.skipIf(!process.env.TEST_DATABASE_URL)('Orphaned files', () => {
	it('removes the folders of outputs and jobs that are gone and keeps the rest', async () => {
		const environment = await useTestDatabase('orphans');
		const { data } = environment;
		const [project] = await db().insert(projects).values({ name: 'Files' }).returning();
		try {
			const [output] = await db()
				.insert(outputs)
				.values({
					projectId: project.id,
					kind: 'summary',
					title: 'Kept',
					content: 'Text',
					citations: [],
					materialIds: [],
					sourceSnapshot: [],
					modelId: 'default'
				})
				.returning();
			const [job] = await db()
				.insert(jobs)
				.values({ projectId: project.id, kind: 'lesson', queue: 'background' })
				.returning();
			const gone = randomUUID();
			const folders = [
				join(data, 'audio', output.id),
				join(data, 'outputs', job.id),
				join(data, 'audio', gone),
				join(data, 'outputs', gone),
				join(data, 'audio', 'not-an-id')
			];
			for (const folder of folders) {
				await mkdir(folder, { recursive: true });
				await writeFile(join(folder, 'file'), 'x');
			}
			await removeOrphanFiles();
			expect(await Promise.all(folders.map(exists))).toEqual([true, true, false, false, true]);
		} finally {
			await db().delete(projects).where(eq(projects.id, project.id));
			await closeDatabase();
			await environment.restore();
		}
	});
	it('does nothing when the data folders do not exist yet', async () => {
		const environment = await useTestDatabase('orphans-empty');
		try {
			await expect(removeOrphanFiles()).resolves.toBeUndefined();
		} finally {
			await closeDatabase();
			await environment.restore();
		}
	});
});
