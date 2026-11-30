import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { audioDir } from './audio';
import { jobCheckpoint } from './job-checkpoints';
import { writeManifest, clipPath } from './voicing';

it('reports the first session clip that voicing will request across interruptions and retries', async () => {
	const data = await mkdtemp(join(tmpdir(), 'studyloom-session-progress-'));
	vi.stubEnv('DATA_DIR', data);
	try {
		const job = {
			id: randomUUID(),
			kind: 'session',
			review: null,
			payload: {},
			materialId: null,
			outputId: null,
			status: 'running'
		} as const;
		expect(await jobCheckpoint(job)).toBeUndefined();
		const directory = audioDir(job.id);
		await mkdir(join(directory, 'parts'), { recursive: true });
		const segment = {
			title: 'A',
			explanation: 'Explanation',
			question: 'Question?',
			keyPoints: ['A'],
			modelAnswer: 'A',
			citations: [{ materialId: randomUUID(), locator: 'page:1' }]
		};
		const script = { title: 'Session', intro: 'Intro', segments: [segment, segment] };
		await writeManifest(directory, { script, requestIds: {} });
		expect(await jobCheckpoint(job)).toEqual({ unit: 'clips', saved: 0, total: 5, next: 1 });
		const keys = ['intro', '000-explanation', '000-question', '001-explanation', '001-question'];
		const file = (key: string) => clipPath(directory, key, 'pcm_24000');
		await writeFile(file('intro'), 'pcm');
		// Writing the file alone is insufficient until its request ID has been committed.
		expect((await jobCheckpoint(job))?.saved).toBe(0);
		await writeManifest(directory, {
			script,
			requestIds: Object.fromEntries(keys.map((key) => [key, 'request-id']))
		});
		await writeFile(file('000-question'), 'pcm');
		for (const status of ['failed', 'queued', 'running'] as const) {
			expect(await jobCheckpoint({ ...job, status })).toEqual({
				unit: 'clips',
				saved: 2,
				total: 5,
				next: 2
			});
		}
		for (const key of keys) await writeFile(file(key), 'pcm');
		expect(await jobCheckpoint(job)).toEqual({ unit: 'clips', saved: 5, total: 5, next: null });
	} finally {
		vi.unstubAllEnvs();
		await rm(data, { recursive: true, force: true });
	}
});
