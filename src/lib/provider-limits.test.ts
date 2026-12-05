import { describe, expect, it } from 'vitest';
import { limitText, resetTime } from './provider-limits';

describe('Provider limit wording', () => {
	it('names the provider and the reset in local time', () => {
		const resetsAt = '2026-11-30T21:20:00Z';
		expect(limitText({ provider: 'Claude', resetsAt })).toEqual({
			title: 'Claude usage limit reached.',
			detail: `It resets at ${resetTime(resetsAt)}.`
		});
		expect(limitText({ provider: 'ElevenLabs', resetsAt }).detail).toBe(
			`They renew at ${resetTime(resetsAt)}.`
		);
	});
	it('says how to recover when no reset was reported', () => {
		expect(limitText({ provider: 'ElevenLabs', resetsAt: null })).toEqual({
			title: 'ElevenLabs credits are used up.',
			detail: 'Voice works again once your credits renew or you upgrade your ElevenLabs plan.'
		});
		expect(limitText({ provider: 'Claude', resetsAt: null }).detail).toBe(
			'It resets on its own; try again later.'
		);
		expect(limitText({ provider: 'Gemini', resetsAt: null })).toEqual({
			title: 'Gemini image quota used up.',
			detail: 'Try again later.'
		});
	});
});
