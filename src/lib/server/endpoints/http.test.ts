import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RequestEvent } from '@sveltejs/kit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { download } from './http';

let directory: string;
let file: string;

beforeAll(async () => {
	directory = await mkdtemp(join(tmpdir(), 'studyloom-download-'));
	file = join(directory, 'summary.mp3');
	await writeFile(file, '0123456789');
});
afterAll(() => rm(directory, { recursive: true, force: true }));

const event = (headers: Record<string, string> = {}, method = 'GET') =>
	({
		request: new Request('http://localhost/api/outputs/x/audio?download', { method, headers }),
		url: new URL('http://localhost/api/outputs/x/audio?download')
	}) as RequestEvent;

const get = (headers?: Record<string, string>, method?: string) =>
	download(event(headers, method), file, 'audio/mpeg', 'Summary.mp3');

describe('download', () => {
	it('sends validators so an interrupted download can resume', async () => {
		const response = await get();
		expect(response.status).toBe(200);
		expect(response.headers.get('etag')).toMatch(/^"[0-9a-z]+-[0-9a-z]+"$/);
		expect(response.headers.get('last-modified')).toBeTruthy();
		expect(response.headers.get('content-disposition')).toMatch(/^attachment;/);
		expect(await response.text()).toBe('0123456789');
	});

	it('resumes from the requested byte while the file is unchanged', async () => {
		const etag = (await get()).headers.get('etag')!;
		const response = await get({ range: 'bytes=4-', 'if-range': etag });
		expect(response.status).toBe(206);
		expect(response.headers.get('content-range')).toBe('bytes 4-9/10');
		expect(await response.text()).toBe('456789');
	});

	it('sends the whole file when the file changed since the interrupted download', async () => {
		const response = await get({ range: 'bytes=4-', 'if-range': '"stale"' });
		expect(response.status).toBe(200);
		expect(await response.text()).toBe('0123456789');
	});

	it('answers HEAD with the headers only', async () => {
		const response = await get({}, 'HEAD');
		expect(response.status).toBe(200);
		expect(response.headers.get('content-length')).toBe('10');
		expect(response.body).toBeNull();
	});
});
