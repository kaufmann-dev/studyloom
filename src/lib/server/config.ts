import { resolve } from 'node:path';
import type { LimitedProvider, ProviderLimitInfo } from '../domain';
export class ClientError extends Error {
	constructor(
		readonly status: 400 | 404 | 409 | 413 | 503,
		message: string
	) {
		super(message);
	}
}
/**
 * A provider refused for lack of usage or credits. Every call fails the same way until the limit
 * resets, so nothing retries it; the API answers 429 and jobs store the provider.
 */
export class ProviderLimit extends Error {
	constructor(
		readonly provider: LimitedProvider,
		readonly resetsAt: Date | null,
		message: string
	) {
		super(message);
	}
	/** A provider can include the time to try again on its final quota response. */
	static fromResponse(provider: LimitedProvider, message: string, response: Response) {
		const retry = response.headers.get('retry-after')?.trim();
		const until =
			retry && (/^\d+$/.test(retry) ? Date.now() + Number(retry) * 1000 : Date.parse(retry));
		const date = typeof until === 'number' ? new Date(until) : null;
		return new ProviderLimit(
			provider,
			date && Number.isFinite(date.getTime()) ? date : null,
			message
		);
	}
	info(): ProviderLimitInfo {
		return { provider: this.provider, resetsAt: this.resetsAt?.toISOString() ?? null };
	}
}
export function required(name: string): string {
	const value = process.env[name];
	if (!value) throw new Error(`Missing required environment variable: ${name}`);
	return value;
}
export function origin(): string {
	return new URL(required('ORIGIN')).origin;
}
export function dataDir(): string {
	return resolve(process.env.DATA_DIR || '.data');
}
export function maxUploadBytes(): number {
	const value = Number(process.env.MAX_UPLOAD_BYTES || 2147483648);
	if (!Number.isSafeInteger(value) || value < 1)
		throw new Error('MAX_UPLOAD_BYTES must be a positive integer.');
	return value;
}
/** The upload limit as arguments for a schema's `max`. */
export function uploadLimit(): [number, string] {
	const limit = maxUploadBytes();
	return [
		limit,
		`This file is larger than the upload limit of ${Math.floor(limit / 1024 / 1024)} MB.`
	];
}
export function safeError(error: unknown): string {
	if (error && typeof error === 'object' && 'path' in error) {
		const code = 'code' in error && typeof error.code === 'string' ? error.code : undefined;
		return code ? `File operation failed (${code}).` : 'File operation failed.';
	}
	let message = error instanceof Error ? error.message : 'The operation failed.';
	for (const name of [
		'CLAUDE_CODE_OAUTH_TOKEN',
		'ELEVENLABS_API_KEY',
		'GEMINI_API_KEY',
		'OIDC_CLIENT_SECRET',
		'DATABASE_URL'
	]) {
		const value = process.env[name];
		if (value) message = message.replaceAll(value, '[redacted]');
	}
	return message
		.replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
		.replace(/sk-ant-[A-Za-z0-9_-]+/g, '[redacted]')
		.slice(0, 2000);
}
