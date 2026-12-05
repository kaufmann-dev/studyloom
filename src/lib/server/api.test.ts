import { describe, expect, it, vi } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import { api } from './api';
import { ProviderLimit } from './config';

vi.mock('./claude', async (importOriginal) => ({
	...(await importOriginal<typeof import('./claude')>()),
	claudeStatus: async () => {
		throw new ProviderLimit(
			'ElevenLabs',
			new Date('2026-11-30T21:20:00Z'),
			'ElevenLabs credits are used up.'
		);
	}
}));
vi.mock('./db', () => ({
	db: () => {
		throw new Error('Database connection failed.');
	}
}));

function event(path: string, request: Request): RequestEvent {
	return {
		url: new URL(path, 'https://studyloom.test'),
		request,
		locals: { session: { subject: 'test', name: 'Test' } }
	} as RequestEvent;
}

describe('API error classification', () => {
	it('reports malformed JSON as a client error', async () => {
		const request = new Request('https://studyloom.test/api/projects', {
			method: 'POST',
			body: '{'
		});
		await expect(api(event('/api/projects', request))).rejects.toMatchObject({ status: 400 });
	});

	it('leaves an unexpected database failure for SvelteKit to report as a server error', async () => {
		const request = new Request('https://studyloom.test/api/projects');
		await expect(api(event('/api/projects', request))).rejects.toThrow(
			'Database connection failed.'
		);
	});

	it('answers a provider limit with 429, naming the provider and its reset', async () => {
		const request = new Request('https://studyloom.test/api/claude');
		await expect(api(event('/api/claude', request))).rejects.toMatchObject({
			status: 429,
			body: {
				message: 'ElevenLabs credits are used up.',
				limit: { provider: 'ElevenLabs', resetsAt: '2026-11-30T21:20:00.000Z' }
			}
		});
	});
});
