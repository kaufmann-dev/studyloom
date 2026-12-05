import type { ProviderLimitInfo } from './domain';

/** A reset time in the reader's own time zone, with the zone named. */
export const resetTime = (value: string) =>
	new Intl.DateTimeFormat(undefined, {
		year: 'numeric',
		month: 'short',
		day: 'numeric',
		hour: 'numeric',
		minute: '2-digit',
		timeZoneName: 'short'
	}).format(new Date(value));

/** What ran out and when it comes back; callers add what is kept and what to do then. */
export function limitText({ provider, resetsAt }: ProviderLimitInfo) {
	const at = resetsAt ? resetTime(resetsAt) : '';
	switch (provider) {
		case 'Claude':
			return {
				title: 'Claude usage limit reached.',
				detail: at ? `It resets at ${at}.` : 'It resets on its own; try again later.'
			};
		case 'ElevenLabs':
			return {
				title: 'ElevenLabs credits are used up.',
				detail: at
					? `They renew at ${at}.`
					: 'Voice works again once your credits renew or you upgrade your ElevenLabs plan.'
			};
		case 'Gemini':
			return {
				title: 'Gemini image quota used up.',
				detail: at ? `It resets at ${at}.` : 'Try again later.'
			};
	}
}
